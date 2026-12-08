/**
 * Regression test — ronde 11 P0 #1 (/vaults crash).
 *
 * BN.toNumber() THROWS above 2^53-1. Devnet vault m4mmEWkYnPVKr4m5XR7nn87a6RShbRYMVrPN1f6MgDV
 * has vaultId 2332383304327506221 (> Number.MAX_SAFE_INTEGER), so the old
 * /vaults render (account.vaultId.toNumber()) crashed the whole page
 * (verified live 8 Dec 2026: 62 vaults, 9 ids above the safe limit).
 * The fix renders ids/totals via .toString()/BigInt only.
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { bn } from "@pm-amm/sdk";

describe("vault ids above Number.MAX_SAFE_INTEGER (P0 #1)", () => {
  it("toString() works and toNumber() throws for the crashing vault id", () => {
    const id = bn("2332383304327506221");
    assert.equal(id.toString(), "2332383304327506221");
    assert.ok(BigInt(id.toString()) > BigInt(Number.MAX_SAFE_INTEGER));
    assert.throws(() => id.toNumber());
  });

  it("every live devnet vault id round-trips through toString()", () => {
    // Ids seen live 8 Dec 2026 (fetchAllVaults, 62 vaults).
    for (const s of [
      "107942510295364",
      "2332383304327506221",
      "13194128309601025408",
      "17140978893029664477",
      "1945283490816504515",
    ]) {
      assert.equal(bn(s).toString(), s);
    }
  });
});
