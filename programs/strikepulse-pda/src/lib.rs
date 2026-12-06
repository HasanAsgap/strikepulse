//! StrikePulse PDA authority — SPIKE (branch `spike/pda-authority`).
//!
//! Lightweight Anchor program that makes an on-chain PDA the authority of
//! NEW pm-AMM markets (program `GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y`,
//! IDL `@pm-amm/sdk@0.2.0`) and resolves them trustlessly from a Pyth
//! `PriceUpdateV2` account.
//!
//! IDL facts the design rests on (see `SPIKE-PDA-20261206.md`):
//! * `resolve_market` — accounts `[signer (signer), market (writable)]`,
//!   arg `winning_side: Side`; docs: "Authority-only". The on-chain check is
//!   `signer.key == market.authority` (else error 6008 `Unauthorized`).
//! * `initialize_market` — accounts `[authority (writable, signer), market
//!   PDA ["market", market_id], collateral_mint, yes_mint, no_mint, vault,
//!   yes/no metadata, token_metadata_program, system, token, rent]`; the
//!   `authority` account is a FREE pubkey parameter — the SDK passes any
//!   `PublicKey` there — and it is stored as `market.authority` (first field
//!   of the `Market` struct). A PDA can therefore be the authority, PROVIDED
//!   it signs `initialize_market` — which only its owning program can do, via
//!   CPI + `invoke_signed`. Precedent inside the same IDL:
//!   `launch_bet_vault` docs: "The vault PDA becomes market.authority
//!   (resolution + creator fee)."
//! * NO instruction in the 36-instruction IDL transfers `market.authority`.
//!   Markets that already exist (authority = keeper wallet) can NEVER be
//!   moved to the PDA. Only NEW markets can be PDA-authority.
//!
//! Trust model of `resolve_via_pda`:
//! * The Wormhole VAA is NOT verified by this program — it is verified by the
//!   Pyth receiver program (`rec5EKMGg6MxZYaMdyBfgwp4d5rB9T1VQH5pJv5LtFJ`)
//!   when the `PriceUpdateV2` account is posted. This program checks the
//!   account is OWNED by that receiver program, the discriminator, and that
//!   `verification_level == Full` (guardian quorum, not partial).
//! * Strike / feed / end_ts are committed on-chain at creation in a
//!   `MarketConfig` PDA — the resolver passes NO price parameters, so a
//!   malicious caller cannot pick a favourable strike or window.
//! * Residual risk (documented, same as the off-chain keeper): any
//!   `PriceUpdateV2` whose `publish_time` falls inside
//!   `[end_ts, end_ts+120s]` is accepted, so a caller could pick the most
//!   favourable in-window update. A TWAP would close this; out of scope.

use anchor_lang::prelude::*;
use anchor_lang::solana_program::{
    account_info::AccountInfo, clock::Clock, instruction::AccountMeta,
    instruction::Instruction, program::invoke_signed, program_error::ProgramError,
    pubkey, sysvar::rent,
};

declare_id!("AnZbjPsfLPwvpecNyPq38PanDQ2VUBxpdxA4XPMZG4Wh");

// ---- External program ids (constants, verified against public sources) ----
/// pm-AMM program (IDL address field, @pm-amm/sdk@0.2.0).
pub const PM_AMM_ID: Pubkey = pubkey!("GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y");
/// Pyth Solana Receiver program (DEFAULT_RECEIVER_PROGRAM_ID,
/// @pythnetwork/pyth-solana-receiver@0.17.0).
pub const PYTH_RECEIVER_ID: Pubkey = pubkey!("rec5EKMGg6MxZYaMdyBfgwp4d5rB9T1VQH5pJv5LtFJ");
/// Metaplex Token Metadata program.
pub const TOKEN_METADATA_PROGRAM_ID: Pubkey =
    pubkey!("metaqbxxUerdq28cj1RbAWkYQm3ybzjb6a8bt518x1s");

// ---- pm-AMM instruction discriminators (Anchor sighash, from the IDL) ----
pub const IX_INITIALIZE_MARKET: [u8; 8] = [35, 35, 189, 193, 155, 48, 170, 203];
pub const IX_RESOLVE_MARKET: [u8; 8] = [155, 23, 80, 173, 46, 74, 23, 239];

/// Anchor account discriminator of pm-AMM `Market` (IDL accounts section).
pub const MARKET_DISCRIMINATOR: [u8; 8] = [219, 190, 213, 55, 0, 227, 198, 154];
/// Anchor account discriminator of Pyth `PriceUpdateV2`
/// (`sha256("account:PriceUpdateV2")[..8]`).
pub const PRICE_UPDATE_V2_DISCRIMINATOR: [u8; 8] = [34, 241, 35, 99, 157, 126, 244, 205];

/// Pyth price feeds this program accepts (Hermes v2, `Crypto.SOL/USD` etc.).
/// SOL/USD
pub const FEED_SOL_USD: [u8; 32] = [
    0xef, 0x0d, 0x8b, 0x6f, 0xda, 0x2c, 0xeb, 0xa4, 0x1d, 0xa1, 0x5d, 0x40, 0x95, 0xd1,
    0xda, 0x39, 0x2a, 0x0d, 0x2f, 0x8e, 0xd0, 0xc6, 0xc7, 0xbc, 0x0f, 0x4c, 0xfa,
    0xc8, 0xc2, 0x80, 0xb5, 0x6d,
];
/// BTC/USD
pub const FEED_BTC_USD: [u8; 32] = [
    0xe6, 0x2d, 0xf6, 0xc8, 0xb4, 0xa8, 0x5f, 0xe1, 0xa6, 0x7d, 0xb4, 0x4d, 0xc1,
    0x2d, 0xe5, 0xdb, 0x33, 0x0f, 0x7a, 0xc6, 0x6b, 0x72, 0xdc, 0x65, 0x8a, 0xfe,
    0xdf, 0x0f, 0x4a, 0x41, 0x5b, 0x43,
];
/// ETH/USD
pub const FEED_ETH_USD: [u8; 32] = [
    0xff, 0x61, 0x49, 0x1a, 0x93, 0x11, 0x12, 0xdd, 0xf1, 0xbd, 0x81, 0x47, 0xcd,
    0x1b, 0x64, 0x13, 0x75, 0xf7, 0x9f, 0x58, 0x25, 0x12, 0x6d, 0x66, 0x54, 0x80,
    0x87, 0x46, 0x34, 0xfd, 0x0a, 0xce,
];

/// Lamports the payer funds the authority PDA with per market creation.
/// Covers rent of the market account + YES/NO mints + vault + metadata
/// created by pm-AMM with the PDA as payer; the excess stays in the PDA.
pub const AUTHORITY_FUND_LAMPORTS: u64 = 50_000_000; // 0.05 SOL

/// Strict resolve guard, identical to the off-chain keeper:
/// `publish_time` must fall in `[end_ts, end_ts + 120s]`.
pub const RESOLVE_WINDOW_SECS: i64 = 120;
/// Max relative confidence: `conf <= 5%` of `|price|`.
pub const MAX_CONF_BPS: u128 = 500; // 5% in bps

#[program]
pub mod strikepulse_pda {
    use super::*;

    /// Create the program config (once). `pyth_receiver` is the Pyth Solana
    /// Receiver program whose ownership of a `PriceUpdateV2` account this
    /// program trusts. On devnet/mainnet pass
    /// `rec5EKMGg6MxZYaMdyBfgwp4d5rB9T1VQH5pJv5LtFJ`; on localnet pass the
    /// locally deployed receiver (or any program id that owns the injected
    /// test price-update account).
    pub fn initialize_config(
        ctx: Context<InitializeConfig>,
        pyth_receiver: Pubkey,
    ) -> Result<()> {
        let config = &mut ctx.accounts.config;
        config.admin = ctx.accounts.admin.key();
        config.pyth_receiver = pyth_receiver;
        config.bump = ctx.bumps.config;
        msg!("config initialized; pyth_receiver={}", pyth_receiver);
        Ok(())
    }

    /// Create a NEW pm-AMM market whose authority is this program's PDA
    /// (`seeds = ["authority"]`), via CPI to `initialize_market`, and record
    /// the strike/feed/end_ts in a `MarketConfig` PDA so `resolve_via_pda`
    /// needs no caller-supplied price parameters.
    pub fn create_market(
        ctx: Context<CreateMarket>,
        market_id: u64,
        end_ts: i64,
        name: String,
        initial_price_bps: u16,
        feed_id: [u8; 32],
        strike_price: i64,
        strike_exponent: i32,
    ) -> Result<()> {
        require!(
            feed_id == FEED_SOL_USD || feed_id == FEED_BTC_USD || feed_id == FEED_ETH_USD,
            SpikeError::FeedNotAllowed
        );
        require!(!name.is_empty() && name.len() <= 64, SpikeError::InvalidNameLen);
        require!(strike_price > 0, SpikeError::InvalidStrike);
        require!(
            (-18..=0).contains(&strike_exponent),
            SpikeError::ExponentOutOfRange
        );
        require!(
            initial_price_bps == 0 || (100..=9900).contains(&initial_price_bps),
            SpikeError::InvalidPriceBps
        );
        let now = Clock::get()?.unix_timestamp;
        require!(end_ts > now, SpikeError::InvalidExpiry);
        require!(
            ctx.accounts.token_metadata_program.key() == TOKEN_METADATA_PROGRAM_ID,
            SpikeError::WrongMetadataProgram
        );
        require!(
            ctx.accounts.token_program.key()
                == pubkey!("TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA"),
            SpikeError::WrongTokenProgram
        );
        require!(
            ctx.accounts.pm_amm_program.key() == PM_AMM_ID,
            SpikeError::WrongPmAmmProgram
        );
        // Verify the metadata PDAs (Metaplex derivation).
        for (meta, mint) in [
            (&ctx.accounts.yes_metadata, &ctx.accounts.yes_mint),
            (&ctx.accounts.no_metadata, &ctx.accounts.no_mint),
        ] {
            let (expected, _) = Pubkey::find_program_address(
                &[
                    b"metadata",
                    TOKEN_METADATA_PROGRAM_ID.as_ref(),
                    mint.key().as_ref(),
                ],
                &TOKEN_METADATA_PROGRAM_ID,
            );
            require!(meta.key() == expected, SpikeError::WrongMetadataPda);
        }

        // Fund the authority PDA so it can pay rent as `initialize_market`
        // payer (the PDA holds the lamports; the excess stays in it).
        anchor_lang::system_program::transfer(
            CpiContext::new(
                ctx.accounts.system_program.to_account_info(),
                anchor_lang::system_program::Transfer {
                    from: ctx.accounts.payer.to_account_info(),
                    to: ctx.accounts.authority.to_account_info(),
                },
            ),
            AUTHORITY_FUND_LAMPORTS,
        )?;

        // Record the strike/feed/end_ts on-chain (immutable per market).
        let cfg = &mut ctx.accounts.market_config;
        cfg.market = ctx.accounts.market.key();
        cfg.market_id = market_id;
        cfg.feed_id = feed_id;
        cfg.strike_price = strike_price;
        cfg.strike_exponent = strike_exponent;
        cfg.end_ts = end_ts;
        cfg.bump = ctx.bumps.market_config;

        // CPI: pm-AMM `initialize_market(market_id, end_ts, name,
        // initial_price_bps)` with the PDA as `authority` (signer via seeds).
        let mut data = Vec::with_capacity(8 + 8 + 8 + 4 + name.len() + 2);
        data.extend_from_slice(&IX_INITIALIZE_MARKET);
        data.extend_from_slice(&market_id.to_le_bytes());
        data.extend_from_slice(&end_ts.to_le_bytes());
        data.extend_from_slice(&(name.len() as u32).to_le_bytes());
        data.extend_from_slice(name.as_bytes());
        data.extend_from_slice(&initial_price_bps.to_le_bytes());

        let ix = Instruction {
            program_id: PM_AMM_ID,
            accounts: vec![
                AccountMeta::new(ctx.accounts.authority.key(), true),
                AccountMeta::new(ctx.accounts.market.key(), false),
                AccountMeta::new_readonly(ctx.accounts.collateral_mint.key(), false),
                AccountMeta::new(ctx.accounts.yes_mint.key(), false),
                AccountMeta::new(ctx.accounts.no_mint.key(), false),
                AccountMeta::new(ctx.accounts.vault.key(), false),
                AccountMeta::new(ctx.accounts.yes_metadata.key(), false),
                AccountMeta::new(ctx.accounts.no_metadata.key(), false),
                AccountMeta::new_readonly(TOKEN_METADATA_PROGRAM_ID, false),
                AccountMeta::new_readonly(ctx.accounts.system_program.key(), false),
                AccountMeta::new_readonly(ctx.accounts.token_program.key(), false),
                AccountMeta::new_readonly(rent::ID, false),
            ],
            data,
        };
        let bump = ctx.bumps.authority;
        invoke_signed(
            &ix,
            &[
                ctx.accounts.pm_amm_program.to_account_info(),
                ctx.accounts.authority.to_account_info(),
                ctx.accounts.market.to_account_info(),
                ctx.accounts.collateral_mint.to_account_info(),
                ctx.accounts.yes_mint.to_account_info(),
                ctx.accounts.no_mint.to_account_info(),
                ctx.accounts.vault.to_account_info(),
                ctx.accounts.yes_metadata.to_account_info(),
                ctx.accounts.no_metadata.to_account_info(),
                ctx.accounts.token_metadata_program.to_account_info(),
                ctx.accounts.system_program.to_account_info(),
                ctx.accounts.token_program.to_account_info(),
                ctx.accounts.rent.to_account_info(),
            ],
            &[&[b"authority", &[bump]]],
        )?;
        msg!(
            "market {} created via PDA authority {}",
            market_id,
            ctx.accounts.authority.key()
        );
        emit!(MarketCreatedViaPda {
            market: ctx.accounts.market.key(),
            market_id,
            authority: ctx.accounts.authority.key(),
            feed_id,
            strike_price,
            strike_exponent,
            end_ts,
        });
        Ok(())
    }

    /// Resolve a PDA-authority market from an on-chain Pyth `PriceUpdateV2`.
    /// Anyone may call (permissionless); the PDA — not the caller — is the
    /// signer of the CPI to pm-AMM `resolve_market`.
    pub fn resolve_via_pda(ctx: Context<ResolveViaPda>, market_id: u64) -> Result<()> {
        let config = &ctx.accounts.market_config;
        require!(config.market_id == market_id, SpikeError::MarketIdMismatch);
        require!(
            config.market == ctx.accounts.market.key(),
            SpikeError::MarketIdMismatch
        );

        // ---- Read the pm-AMM Market account (manual layout, IDL `types`) ----
        // 8 disc | authority 32 | market_id 8 | collateral 32 | yes 32 |
        // no 32 | vault 32 | start_ts 8 | end_ts 8 | ... | resolved @312
        let market_data = ctx.accounts.market.try_borrow_data()?;
        require!(
            market_data.len() >= 429,
            SpikeError::BadMarketAccount
        );
        require!(
            market_data[0..8] == MARKET_DISCRIMINATOR,
            SpikeError::BadMarketAccount
        );
        let market_authority = Pubkey::new_from_array(
            market_data[8..40].try_into().unwrap(),
        );
        require!(
            market_authority == ctx.accounts.authority.key(),
            SpikeError::WrongMarketAuthority
        );
        let market_end_ts = i64::from_le_bytes(market_data[184..192].try_into().unwrap());
        require!(
            market_end_ts == config.end_ts,
            SpikeError::MarketEndTsMismatch
        );
        require!(market_data[312] == 0, SpikeError::MarketAlreadyResolved);
        let now = Clock::get()?.unix_timestamp;
        require!(now >= market_end_ts, SpikeError::MarketNotExpired);
        // Drop the immutable borrow BEFORE the CPI below: the CPI needs a
        // mutable borrow of the same (writable) market account.
        drop(market_data);

        // ---- Validate the Pyth PriceUpdateV2 account ----
        require!(
            ctx.accounts.price_update.owner == &ctx.accounts.config.pyth_receiver,
            SpikeError::WrongPriceUpdateOwner
        );
        let pu = ctx.accounts.price_update.try_borrow_data()?;
        require!(
            pu.len() >= 133,
            SpikeError::BadPriceUpdateAccount
        );
        require!(
            pu[0..8] == PRICE_UPDATE_V2_DISCRIMINATOR,
            SpikeError::BadPriceUpdateDiscriminator
        );
        // verification_level: 0 = Partial(num_signatures: u8), 1 = Full.
        // Full only: guardian quorum, not a partial update.
        require!(pu[40] == 1, SpikeError::NotFullyVerified);
        let m = 41usize; // price_message offset for Full
        let feed_id: [u8; 32] = pu[m..m + 32].try_into().unwrap();
        require!(feed_id == config.feed_id, SpikeError::FeedMismatch);
        let price = i64::from_le_bytes(pu[m + 32..m + 40].try_into().unwrap());
        let conf = u64::from_le_bytes(pu[m + 40..m + 48].try_into().unwrap());
        let exponent = i32::from_le_bytes(pu[m + 48..m + 52].try_into().unwrap());
        let publish_time = i64::from_le_bytes(pu[m + 52..m + 60].try_into().unwrap());
        // All price fields are now locals; drop the borrow (defensive: the
        // CPI below must not trip on a lingering immutable borrow).
        drop(pu);
        require!(price != 0, SpikeError::InvalidPrice);
        require!(
            publish_time >= config.end_ts
                && publish_time <= config.end_ts + RESOLVE_WINDOW_SECS,
            SpikeError::PublishTimeOutOfWindow
        );
        // conf <= 5% of |price|: conf * 10_000 <= |price| * 500 (u128 math).
        let abs_price = (price as i128).unsigned_abs();
        require!(
            (conf as u128) * 10_000 <= abs_price * (MAX_CONF_BPS as u128),
            SpikeError::ConfidenceTooHigh
        );
        // Scale the Pyth price to the strike's exponent and compare.
        let diff = exponent - config.strike_exponent;
        require!((-18..=18).contains(&diff), SpikeError::ExponentOutOfRange);
        let winning_yes = if diff >= 0 {
            let scaled = (price as i128)
                .checked_mul(10i128.checked_pow(diff as u32).unwrap_or(0))
                .ok_or(SpikeError::MathOverflow)?;
            scaled > config.strike_price as i128
        } else {
            let scaled_strike = (config.strike_price as i128)
                .checked_mul(10i128.checked_pow((-diff) as u32).unwrap_or(0))
                .ok_or(SpikeError::MathOverflow)?;
            (price as i128) > scaled_strike
        };
        let side: u8 = if winning_yes { 0 } else { 1 }; // Side::Yes = 0, No = 1

        // ---- CPI: pm-AMM `resolve_market(winning_side)` ----
        let mut data = Vec::with_capacity(9);
        data.extend_from_slice(&IX_RESOLVE_MARKET);
        data.push(side);
        let ix = Instruction {
            program_id: PM_AMM_ID,
            accounts: vec![
                AccountMeta::new_readonly(ctx.accounts.authority.key(), true),
                AccountMeta::new(ctx.accounts.market.key(), false),
            ],
            data,
        };
        let bump = ctx.bumps.authority;
        require!(
            ctx.accounts.pm_amm_program.key() == PM_AMM_ID,
            SpikeError::WrongPmAmmProgram
        );
        invoke_signed(
            &ix,
            &[
                ctx.accounts.pm_amm_program.to_account_info(),
                ctx.accounts.authority.to_account_info(),
                ctx.accounts.market.to_account_info(),
            ],
            &[&[b"authority", &[bump]]],
        )?;
        msg!(
            "market {} resolved via PDA: side={} price={} exp={} publish_time={}",
            market_id,
            side,
            price,
            exponent,
            publish_time
        );
        emit!(ResolvedViaPda {
            market: ctx.accounts.market.key(),
            market_id,
            feed_id,
            price,
            conf,
            exponent,
            publish_time,
            winning_side: side,
        });
        Ok(())
    }
}

// ------------------------------- State -----------------------------------

#[account]
pub struct Config {
    pub admin: Pubkey,
    pub pyth_receiver: Pubkey,
    pub bump: u8,
}

#[account]
pub struct MarketConfig {
    pub market: Pubkey,
    pub market_id: u64,
    pub feed_id: [u8; 32],
    pub strike_price: i64,
    pub strike_exponent: i32,
    pub end_ts: i64,
    pub bump: u8,
}

// ------------------------------ Accounts ---------------------------------

#[derive(Accounts)]
pub struct InitializeConfig<'info> {
    #[account(mut)]
    pub admin: Signer<'info>,
    #[account(
        init,
        payer = admin,
        space = 8 + 32 + 32 + 1,
        seeds = [b"config"],
        bump
    )]
    pub config: Account<'info, Config>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
#[instruction(
    market_id: u64,
    end_ts: i64,
    name: String,
    initial_price_bps: u16,
    feed_id: [u8; 32],
    strike_price: i64,
    strike_exponent: i32
)]
pub struct CreateMarket<'info> {
    #[account(mut)]
    pub payer: Signer<'info>,
    /// The authority PDA — signer of the CPI, payer of pm-AMM rent.
    #[account(mut, seeds = [b"authority"], bump)]
    /// CHECK: The authority PDA (seeds ["authority"]); validated by the seeds constraint and used as the CPI signer via invoke_signed.
    pub authority: UncheckedAccount<'info>,
    #[account(
        init,
        payer = payer,
        space = 8 + 32 + 8 + 32 + 8 + 4 + 8 + 1,
        seeds = [b"market-config", market_id.to_le_bytes().as_ref()],
        bump
    )]
    pub market_config: Account<'info, MarketConfig>,
    /// pm-AMM market PDA (created by the CPI, not by us).
    #[account(
        mut,
        seeds = [b"market", market_id.to_le_bytes().as_ref()],
        bump,
        seeds::program = PM_AMM_ID
    )]
    /// CHECK: The pm-AMM market PDA (seeds ["market", market_id] under the pm-AMM program); validated by the seeds constraint; its data is parsed and checked manually in the handler.
    pub market: UncheckedAccount<'info>,
    /// CHECK: Any SPL mint; passed through to pm-AMM initialize_market, which validates it as a mint.
    pub collateral_mint: UncheckedAccount<'info>,
    #[account(
        mut,
        seeds = [b"yes_mint", market.key().as_ref()],
        bump,
        seeds::program = PM_AMM_ID
    )]
    /// CHECK: The pm-AMM YES mint PDA (seeds ["yes_mint", market]); validated by the seeds constraint.
    pub yes_mint: UncheckedAccount<'info>,
    #[account(
        mut,
        seeds = [b"no_mint", market.key().as_ref()],
        bump,
        seeds::program = PM_AMM_ID
    )]
    /// CHECK: The pm-AMM NO mint PDA (seeds ["no_mint", market]); validated by the seeds constraint.
    pub no_mint: UncheckedAccount<'info>,
    #[account(
        mut,
        seeds = [b"vault", market.key().as_ref()],
        bump,
        seeds::program = PM_AMM_ID
    )]
    /// CHECK: The pm-AMM market vault PDA (seeds ["vault", market]); validated by the seeds constraint.
    pub vault: UncheckedAccount<'info>,
    #[account(mut)]
    /// CHECK: Metaplex metadata PDA for the YES mint; derivation checked in the handler.
    pub yes_metadata: UncheckedAccount<'info>,
    #[account(mut)]
    /// CHECK: Metaplex metadata PDA for the NO mint; derivation checked in the handler.
    pub no_metadata: UncheckedAccount<'info>,
    /// CHECK: Must equal the Metaplex Token Metadata program id; checked in the handler.
    pub token_metadata_program: UncheckedAccount<'info>,
    /// CHECK: Must equal the SPL Token program id; checked in the handler.
    pub token_program: UncheckedAccount<'info>,
    pub system_program: Program<'info, System>,
    pub rent: Sysvar<'info, Rent>,
    /// CHECK: pm-AMM program account (readonly); must be passed so the runtime
    /// can resolve the CPI callee, and its key is checked against PM_AMM_ID.
    pub pm_amm_program: UncheckedAccount<'info>,
}

#[derive(Accounts)]
#[instruction(market_id: u64)]
pub struct ResolveViaPda<'info> {
    /// Anyone may call; pays only the transaction fee.
    pub caller: Signer<'info>,
    #[account(seeds = [b"authority"], bump)]
    /// CHECK: The authority PDA (seeds ["authority"]); validated by the seeds constraint and used as the CPI signer via invoke_signed.
    pub authority: UncheckedAccount<'info>,
    #[account(
        seeds = [b"config"],
        bump
    )]
    pub config: Account<'info, Config>,
    #[account(
        seeds = [b"market-config", market_id.to_le_bytes().as_ref()],
        bump,
        constraint = market_config.market == market.key()
    )]
    pub market_config: Account<'info, MarketConfig>,
    #[account(
        mut,
        seeds = [b"market", market_id.to_le_bytes().as_ref()],
        bump,
        seeds::program = PM_AMM_ID
    )]
    /// CHECK: The pm-AMM market PDA (seeds ["market", market_id] under the pm-AMM program); validated by the seeds constraint; its data is parsed and checked manually in the handler.
    pub market: UncheckedAccount<'info>,
    /// Pyth PriceUpdateV2 account (owner must be `config.pyth_receiver`).
    /// CHECK: Pyth PriceUpdateV2 account; owner must be config.pyth_receiver and its bytes are parsed and validated in the handler.
    pub price_update: UncheckedAccount<'info>,
    /// CHECK: pm-AMM program account (readonly); must be passed so the runtime
    /// can resolve the CPI callee, and its key is checked against PM_AMM_ID.
    pub pm_amm_program: UncheckedAccount<'info>,
}

// ------------------------------- Events ----------------------------------

#[event]
pub struct MarketCreatedViaPda {
    pub market: Pubkey,
    pub market_id: u64,
    pub authority: Pubkey,
    pub feed_id: [u8; 32],
    pub strike_price: i64,
    pub strike_exponent: i32,
    pub end_ts: i64,
}

#[event]
pub struct ResolvedViaPda {
    pub market: Pubkey,
    pub market_id: u64,
    pub feed_id: [u8; 32],
    pub price: i64,
    pub conf: u64,
    pub exponent: i32,
    pub publish_time: i64,
    pub winning_side: u8, // 0 = Yes, 1 = No
}

// ------------------------------- Errors ----------------------------------

#[error_code]
pub enum SpikeError {
    #[msg("Feed id is not in the allowlist (SOL/BTC/ETH USD only)")]
    FeedNotAllowed,
    #[msg("Market name must be 1-64 bytes")]
    InvalidNameLen,
    #[msg("Strike price must be positive")]
    InvalidStrike,
    #[msg("Strike exponent out of range [-18, 0]")]
    ExponentOutOfRange,
    #[msg("initial_price_bps must be 0 or in [100, 9900]")]
    InvalidPriceBps,
    #[msg("end_ts must be in the future")]
    InvalidExpiry,
    #[msg("Wrong Metaplex token metadata program")]
    WrongMetadataProgram,
    #[msg("Wrong token program")]
    WrongTokenProgram,
    #[msg("Wrong metadata PDA for the YES/NO mint")]
    WrongMetadataPda,
    #[msg("MarketConfig market_id does not match the argument")]
    MarketIdMismatch,
    #[msg("Market account is malformed")]
    BadMarketAccount,
    #[msg("Market authority is not this program's PDA")]
    WrongMarketAuthority,
    #[msg("Market end_ts does not match MarketConfig")]
    MarketEndTsMismatch,
    #[msg("Market already resolved")]
    MarketAlreadyResolved,
    #[msg("Market has not expired yet")]
    MarketNotExpired,
    #[msg("PriceUpdateV2 account is not owned by the configured Pyth receiver")]
    WrongPriceUpdateOwner,
    #[msg("PriceUpdateV2 account is malformed")]
    BadPriceUpdateAccount,
    #[msg("PriceUpdateV2 discriminator mismatch")]
    BadPriceUpdateDiscriminator,
    #[msg("Price update is not fully verified (guardian quorum required)")]
    NotFullyVerified,
    #[msg("Price feed id does not match MarketConfig")]
    FeedMismatch,
    #[msg("publish_time is outside [end_ts, end_ts+120s]")]
    PublishTimeOutOfWindow,
    #[msg("Confidence exceeds 5% of price")]
    ConfidenceTooHigh,
    #[msg("Pyth price is zero")]
    InvalidPrice,
    #[msg("Math overflow while scaling the price")]
    MathOverflow,
    #[msg("pm_amm_program account is not the pm-AMM program id")]
    WrongPmAmmProgram,
}
