# ADR 0007: Encryption of tokens and OAuth client secrets at rest

- Status: Accepted
- Date: 2026-11-25

## Decision

- Root secret `ENCRYPTION_KEY` (Cloudflare secret, at least 32 characters of random text, e.g.
  `openssl rand -base64 32`). Its UTF-8 bytes are the HKDF input keying material.
- Data keys are derived with HKDF-SHA-256 from the root secret, one per purpose
  (`oauth-token`, `oauth-client`), so one purpose's ciphertext cannot be decrypted as another's.
- AES-256-GCM via Web Crypto, 96-bit random nonce per encryption.
- Additional authenticated data binds the ciphertext to its record, for example
  `oauth_tokens:<connection_id>`. A ciphertext copied to another row fails to decrypt.
- Stored format: `v1.<keyId>.<base64url nonce>.<base64url ciphertext>`. `keyId` names the root
  key (`ENCRYPTION_KEY_ID`, default `k1`) so a later rotation can keep `ENCRYPTION_KEY_PREVIOUS`
  for decryption.

## Consequences

- Losing `ENCRYPTION_KEY` means reconnecting every account and re-entering OAuth client secrets.
  No calendar data is lost.
- Key rotation is not implemented: `ENCRYPTION_KEY_PREVIOUS` is not read, and changing
  `ENCRYPTION_KEY` has the same effect as losing it. The format leaves room for rotation.
