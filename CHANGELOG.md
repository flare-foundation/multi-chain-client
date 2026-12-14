# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/),
and this project adheres to
[Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## \[[Unreleased]\]

### Fixed

### Added


# \[[v4.5.2](https://www.npmjs.com/package/@flarenetwork/mcc/v/4.5.2)\] - 2026-12-14

### Added

* XRP `XrpTransaction` constructor option `applyPendingFixes`, default false. It
  applies parsing updates for recent XRPL amendments and rippled releases. A
  later release makes them the default.


# \[[v4.5.1](https://www.npmjs.com/package/@flarenetwork/mcc/v/4.5.1)\] - 2026-10-15

### Fixed

* XRP `balanceDecreasingSummary` determines the payment reference with the same
  `isNativePayment` check that `paymentSummary` and `paymentNonexistenceSummary`
  use, so the three summaries treat a `Payment` the same way.


# \[[v4.5.0](https://www.npmjs.com/package/@flarenetwork/mcc/v/4.5.0)\] - 2026-06-01

### Added

* XRP specific `XRPpaymentSummary` implementation matching the FDC attestation spec.
* XRP destination-tag getter on `XrpTransaction`.
* XRP first-reference helper used by payment summaries to pick the canonical
  payment reference from MemoData.
* Type-safe handling of every `Payment.Amount` shape per the XRPL
  currency-formats spec: XRP drops (string), IOU (3-char or 40-hex currency),
  and MPT (detected structurally via `mpt_issuance_id` so MPT is recognized on
  `xrpl` 2.14 despite the lib not modeling it). Replaces the unsafe
  `as IssuedCurrencyAmount` cast in `currencyName`.
* Merkle tree implementation imported from `js-flare-common` instead of being
  maintained locally; source-addresses-root tests cross-checked against the
  XRP indexer counterpart.
* npm releases are now published with provenance.

### Fixed

* `XrpTransaction.isNativePayment` now requires XRP on both sides of a Payment.
  Previously only the delivered `Amount` was inspected, so cross-currency
  payments (`Amount=XRP`, `SendMax=IOU`) where the sender debits an IOU but the
  destination receives XRP were misclassified as native. They are now treated
  as non-native, and downstream methods (`paymentSummary`,
  `paymentNonexistenceSummary`) return `NotNativePayment` for them. This
  matches rippled's `xrpDirect` rule in `Payment::preflight`.
* `XrpTransaction.isNativePayment` additionally rejects any Payment carrying
  the `tfPartialPayment` flag. Rippled already rejects this combination at
  preflight (`temBAD_SEND_XRP_PARTIAL`) so it cannot appear in a validated
  ledger, but the local guard enforces the invariant defensively and lets
  callers rely on `payment.Amount` being the delivered amount rather than a
  cap.
* `stdPaymentReference` no longer falls back to UTF-8-decoding non-hex
  `MemoData`. Any `MemoData` that is not already a literal 32-byte hex string
  now resolves to `ZERO_BYTES_32`, matching the XRP indexer used as ground
  truth by the FDC attestation pipeline (previously MCC and the indexer could
  disagree on the same transaction).
* Missing `MemoData` on an XRPL memo is now treated as `undefined` rather than
  producing a spurious value.
* `tec` result-code taxonomy refreshed against current rippled:
  * `tecAMM_UNFUNDED` renamed to `tecUNFUNDED_AMM` to match the wire value
    (the prior spelling never matched, so AMM funding failures fell through
    the exhaustive-switch guard).
  * Added XChain bridge codes, Oracle/PriceOracle codes, and newer-amendment
    codes (`tecLOCKED`, `tecBAD_CREDENTIALS`, `tecWRONG_ASSET`,
    `tecLIMIT_EXCEEDED`, `tecPSEUDO_ACCOUNT`, `tecPRECISION_LOSS`), all
    classified as `SENDER_FAILURE`.
  * Documented why `tecHOOK_REJECTED` (Xahau-only) and
    `terNO_DELEGATE_PERMISSION` (handled by the `ter`-prefix branch) are
    deliberately excluded from the `tec` union.
* `tecNO_PERMISSION` is now disambiguated by the presence of `DomainID`:
  sender-attached `sfDomainID` failures (permissioned-DEX, sender's choice)
  are classified as `SENDER_FAILURE`; destination-side `lsfDepositAuth`
  failures remain `RECEIVER_FAILURE`. Previously all `tecNO_PERMISSION`
  results were attributed to the receiver.
* UTXO `stdPaymentReference` corrected.
* `unPrefix0x` made consistent across call sites.


# \[[v4.4.0](https://www.npmjs.com/package/@flarenetwork/mcc/v/4.4.0)\] 

### Added

* Reformating according to new handbook and dev structure
* Removing axios rate limiting
* Balance decreasing logic update for xrp transactions
* Payment update for utxo for inUtxo and outUtxo to work as standard address hash indicators for values above 2**16, and is backwards compatible for values below that threshold.
* Upgrading ontToOne extraction according to spec


# \[[v4.3.0](https://www.npmjs.com/package/@flarenetwork/mcc/v/4.3.0)\] - 2025-04-01  

### Fixed
* toOne filed for UTXO transactions
* Typo fixes
* Removed Axios rate limiter object


# \[[v4.0.1](https://www.npmjs.com/package/@flarenetwork/mcc/v/4.0.1)\] - 2023-12-06  

### Changed
* Adaptation of full indexing on transaction and block objects on BTC and DOGE
  * Every UTXO transaction now has all inputs and outputs with their values
  * All summary methods now assume that feature
* Removed BN dependency and added BigInt dependency where necessary
* Using median time on BTC and DOGE chains

## OLD changelog

# 3.2.0
- Removed un-maintained instances for ALGO and LTC
- Added the support for BTC version 25 (full tx verbosity)
- Doge and btc transaction logic separation (due to node change)

# 3.1.0

* Dogecoin transaction parsing fix 
* Removed circular dependency issues

# 3.0.3

* bugfix transaction confirmation check in utxo core (doge does not provide this in response)

# 3.0.2

* added `_data` and `_additional` data to all base project to enable reading of private data
* updated payment summary tests for BTC chain

# 3.0.1

* updated base objects to not be generic to response type

# 3.0.0

* Updated XRP Transaction and block getters 
* Using XRP Transactions meta prop to analyze affected nodes
* Added FullBlock<T> object that extends Block object and has a getter returning MCC Transaction objects for the underlying chain.
