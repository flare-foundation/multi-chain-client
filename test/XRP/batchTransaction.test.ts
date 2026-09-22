// pnpm test test/XRP/batchTransaction.test.ts

import { expect } from "chai";
import {
    BalanceDecreasingSummaryStatus,
    MCC,
    PaymentNonexistenceSummaryStatus,
    PaymentSummaryStatus,
    TransactionSuccessStatus,
    XrpTransaction,
    ZERO_BYTES_32,
    standardAddressHash,
} from "../../src";
import { AddressAmountEqual, getTestFile, singleAddressAmountEqual } from "../testUtils";

const XRPDevnetConnection = {
    url: process.env.XRP_URL_DEVNET || "https://s.devnet.rippletest.net:51234/",
    username: process.env.XRP_USERNAME_DEVNET || "",
    password: process.env.XRP_PASSWORD_DEVNET || "",
};

// Accounts used by the devnet batches.
const A = "rBLStaGbTMBm6nNfp7R1QRxdgGkMXGdiZw";
const B = "rJ9vkAERpq3dB3jxjB3vewtuCPtYZZJErA";
const C = "rUG9Rfgj6Gb8fCDzYQvbb5LTxC9U1g91y5";
const D = "r3B1phsymTyFNudcmxRHYxdMn3R2pF1fW4";
const THIRD_PARTY = "rLuigs7kJfBbtWze8NTU8pbo7PmDHa6shp";

const ROOT: Record<string, string> = {
    [A]: "0xaf818df87015f50ec938284c49f9783dd9bbf9980490598666dce02ac8d1520a",
    [B]: "0x74a820dbd26c86ba5b0dd9212f261cbc6c4d9f9fa19142fe875339283285ffe2",
    [C]: "0xb9179061721e913cb40ec7818373814723bbe06baf09d6b3de2bbffaccd22b0f",
    [D]: "0x27c6fb104428e36679e5d9740fde89fe5de5ca7384518c5590f237f9d3d216eb",
    [THIRD_PARTY]: "0xaeb11c25f5f1ba758950781a21b5dfd6d4b1f393f2d33144960a643019072c21",
};

// Batch mode flags (XLS-56). Exactly one is set on the outer transaction.
const tfAllOrNothing = 0x00010000;
const tfOnlyOne = 0x00020000;
const tfUntilFailure = 0x00040000;
const tfIndependent = 0x00080000;
// Set on every inner transaction so it can never be submitted standalone.
const tfInnerBatchTxn = 0x40000000;

interface InnerPaymentCase {
    label: string;
    txid: string;
    sender: string;
    receiver: string;
    amount: bigint;
    destinationTag: number;
}

/**
 * One ledger entry a batch produced, reduced to what a
 * BalanceDecreasingTransaction attestation needs: the hash to attest against,
 * and the single account whose balance that hash can prove decreased.
 */
interface BalanceDecreasingCase {
    txid: string;
    spender: string;
    spentAmount: bigint;
}

interface BatchCase {
    label: string;
    mode: string;
    modeFlag: number;
    outerTxid: string;
    submitter: string;
    outerFee: bigint;
    blockTimestamp: number;
    /** Ledger the whole batch — outer and inners — landed in. */
    ledger: number;
    /** Inner transactions in `RawTransactions` order, by type. */
    innerTypes: string[];
    /**
     * Every ledger entry of this batch — the outer transaction first, then each inner
     * one — with the account whose balance it decreases and by how much.
     */
    balanceDecreasingTxids: BalanceDecreasingCase[];
    /** The subset of `balanceDecreasingTxids` that are Payments, with the detail the payment tests need. */
    innerPayments: InnerPaymentCase[];
}

// The one inner transaction that is not a Payment: the AccountSet from batch 5.
const ACCOUNT_SET_TXID = "1BDC5EBBD05385B163EEFCF0715B9852DC674F5FA52A161D8006ACD4A299D9F5";

const BATCHES: BatchCase[] = [
    {
        label: "1. Single-account AllOrNothing",
        mode: "AllOrNothing",
        modeFlag: tfAllOrNothing,
        outerTxid: "D7B4D4595920816F9D3768245D01F640FEEA745168387C2AEFA10D25440A8736",
        submitter: A,
        outerFee: BigInt(4),
        blockTimestamp: 1789456882,
        ledger: 5326246,
        innerTypes: ["Payment", "Payment"],
        balanceDecreasingTxids: [
            // The outer Batch moves nothing but the fee its submitter paid.
            {
                txid: "D7B4D4595920816F9D3768245D01F640FEEA745168387C2AEFA10D25440A8736",
                spender: A,
                spentAmount: BigInt(4),
            },
            {
                txid: "43F2A0759D81485A3D239A3BC3758CA1A7D159F60EC1E7D8E0BF8701FEB84C04",
                spender: A,
                spentAmount: BigInt(2000000),
            },
            {
                txid: "31A1080810B2641AB6143B5517C97C49601668D4E7937F26757E4C6C763F8B58",
                spender: A,
                spentAmount: BigInt(3000000),
            },
        ],
        innerPayments: [
            {
                label: "inner0",
                txid: "43F2A0759D81485A3D239A3BC3758CA1A7D159F60EC1E7D8E0BF8701FEB84C04",
                sender: A,
                receiver: B,
                amount: BigInt(2000000),
                destinationTag: 101,
            },
            {
                label: "inner1",
                txid: "31A1080810B2641AB6143B5517C97C49601668D4E7937F26757E4C6C763F8B58",
                sender: A,
                receiver: C,
                amount: BigInt(3000000),
                destinationTag: 102,
            },
        ],
    },
    {
        label: "2. Single-account OnlyOne",
        mode: "OnlyOne",
        modeFlag: tfOnlyOne,
        outerTxid: "B97878F322FEF40DAE24E04794432C2361D2CF94B5CDB0773ED597DDD91F975C",
        submitter: A,
        outerFee: BigInt(4),
        blockTimestamp: 1789456891,
        ledger: 5326248,
        // Two inner transactions were submitted; OnlyOne applies the first that
        // succeeds, so only inner0 exists as a ledger entry.
        innerTypes: ["Payment", "Payment"],
        balanceDecreasingTxids: [
            // The outer Batch moves nothing but the fee its submitter paid.
            {
                txid: "B97878F322FEF40DAE24E04794432C2361D2CF94B5CDB0773ED597DDD91F975C",
                spender: A,
                spentAmount: BigInt(4),
            },
            {
                txid: "0694A236B71BDFA1201E76A45C653C0AACC1480F7BD9B1FB541BAD4413C9C2D4",
                spender: A,
                spentAmount: BigInt(2000000),
            },
        ],
        innerPayments: [
            {
                label: "inner0 (the only one applied)",
                txid: "0694A236B71BDFA1201E76A45C653C0AACC1480F7BD9B1FB541BAD4413C9C2D4",
                sender: A,
                receiver: B,
                amount: BigInt(2000000),
                destinationTag: 201,
            },
        ],
    },
    {
        label: "3. Single-account UntilFailure",
        mode: "UntilFailure",
        modeFlag: tfUntilFailure,
        outerTxid: "BCDAE9856B7C88F7DC4D2EFCE00E05159D2AD9126ED4E0B1902F3969787FAE49",
        submitter: A,
        outerFee: BigInt(4),
        blockTimestamp: 1789456900,
        ledger: 5326250,
        innerTypes: ["Payment", "Payment"],
        balanceDecreasingTxids: [
            // The outer Batch moves nothing but the fee its submitter paid.
            {
                txid: "BCDAE9856B7C88F7DC4D2EFCE00E05159D2AD9126ED4E0B1902F3969787FAE49",
                spender: A,
                spentAmount: BigInt(4),
            },
            {
                txid: "C1137C66F19C5F392C54CEECBF1FACF5F2C9461E00BBE2EC3D43FE9D865A55F2",
                spender: A,
                spentAmount: BigInt(2000000),
            },
            {
                txid: "B795749197112C66991F788715CD3971E96D74EE6BA04AAC2CBEEBA96B82DC55",
                spender: A,
                spentAmount: BigInt(3000000),
            },
        ],
        innerPayments: [
            {
                label: "inner0",
                txid: "C1137C66F19C5F392C54CEECBF1FACF5F2C9461E00BBE2EC3D43FE9D865A55F2",
                sender: A,
                receiver: B,
                amount: BigInt(2000000),
                destinationTag: 301,
            },
            {
                label: "inner1",
                txid: "B795749197112C66991F788715CD3971E96D74EE6BA04AAC2CBEEBA96B82DC55",
                sender: A,
                receiver: C,
                amount: BigInt(3000000),
                destinationTag: 302,
            },
        ],
    },
    {
        label: "4. Single-account Independent",
        mode: "Independent",
        modeFlag: tfIndependent,
        outerTxid: "38D80D2DF582D4B0A07202259E9F8F74EC9B677B5E559612B0093E3C5E595446",
        submitter: A,
        outerFee: BigInt(4),
        blockTimestamp: 1789456902,
        ledger: 5326252,
        innerTypes: ["Payment", "Payment"],
        balanceDecreasingTxids: [
            // The outer Batch moves nothing but the fee its submitter paid.
            {
                txid: "38D80D2DF582D4B0A07202259E9F8F74EC9B677B5E559612B0093E3C5E595446",
                spender: A,
                spentAmount: BigInt(4),
            },
            {
                txid: "59A834653A65769657E07789ABCBB062DAE0DF3EE8BCD833B431936337738577",
                spender: A,
                spentAmount: BigInt(2000000),
            },
            {
                txid: "20B630F251E6552AE070D1C73988C64FF55ED7C01E2DAA15B5A99F2A9EE81B91",
                spender: A,
                spentAmount: BigInt(3000000),
            },
        ],
        innerPayments: [
            {
                label: "inner0",
                txid: "59A834653A65769657E07789ABCBB062DAE0DF3EE8BCD833B431936337738577",
                sender: A,
                receiver: B,
                amount: BigInt(2000000),
                destinationTag: 401,
            },
            {
                label: "inner1",
                txid: "20B630F251E6552AE070D1C73988C64FF55ED7C01E2DAA15B5A99F2A9EE81B91",
                sender: A,
                receiver: C,
                amount: BigInt(3000000),
                destinationTag: 402,
            },
        ],
    },
    {
        label: "5. Mixed inner types (Payment + AccountSet)",
        mode: "Independent",
        modeFlag: tfIndependent,
        outerTxid: "63A3F4AAD8F9FF8B3B6FFDAB67163B5EE6005982BA53A2353414C90993B41E84",
        submitter: A,
        outerFee: BigInt(4),
        blockTimestamp: 1789456911,
        ledger: 5326254,
        innerTypes: ["Payment", "AccountSet"],
        balanceDecreasingTxids: [
            // The outer Batch moves nothing but the fee its submitter paid.
            {
                txid: "63A3F4AAD8F9FF8B3B6FFDAB67163B5EE6005982BA53A2353414C90993B41E84",
                spender: A,
                spentAmount: BigInt(4),
            },
            {
                txid: "6D81FDD66F4BAAC0CE3335FD884EAF9CF86FEFC1150B417DA8D98448210E5FFB",
                spender: A,
                spentAmount: BigInt(1000000),
            },
            // The AccountSet moves nothing and, being an inner, charges no fee. It still
            // proves a decrease — of zero drops — through the fee-signer fallback in
            // `balanceDecreasingSummary`. Before Batch this branch could never return zero,
            // because every transaction charged a fee.
            { txid: ACCOUNT_SET_TXID, spender: A, spentAmount: BigInt(0) },
        ],
        innerPayments: [
            {
                label: "inner0 (Payment)",
                txid: "6D81FDD66F4BAAC0CE3335FD884EAF9CF86FEFC1150B417DA8D98448210E5FFB",
                sender: A,
                receiver: B,
                amount: BigInt(1000000),
                destinationTag: 501,
            },
        ],
    },
    {
        label: "6. Multi-account AllOrNothing (C and D each pay A)",
        mode: "AllOrNothing",
        modeFlag: tfAllOrNothing,
        outerTxid: "388A00146DC1051974357FDE73B6205B9F6EAC536D5FAA955EF56A070AC5997B",
        submitter: THIRD_PARTY,
        outerFee: BigInt(6),
        blockTimestamp: 1789456921,
        ledger: 5326258,
        innerTypes: ["Payment", "Payment"],
        balanceDecreasingTxids: [
            // The outer Batch moves nothing but the fee its submitter paid.
            {
                txid: "388A00146DC1051974357FDE73B6205B9F6EAC536D5FAA955EF56A070AC5997B",
                spender: THIRD_PARTY,
                spentAmount: BigInt(6),
            },
            {
                txid: "540FB81B30368905056D0E67D32B98F1DF64B0BA2FCB6429214A8F5F369CBBE3",
                spender: C,
                spentAmount: BigInt(4000000),
            },
            {
                txid: "E6B064CA42773CF9407D4D8BAB92F2FA4C76FE610D5A1E20E48888755142559F",
                spender: D,
                spentAmount: BigInt(6000000),
            },
        ],
        innerPayments: [
            {
                label: "inner from C",
                txid: "540FB81B30368905056D0E67D32B98F1DF64B0BA2FCB6429214A8F5F369CBBE3",
                sender: C,
                receiver: A,
                amount: BigInt(4000000),
                destinationTag: 701,
            },
            {
                label: "inner from D",
                txid: "E6B064CA42773CF9407D4D8BAB92F2FA4C76FE610D5A1E20E48888755142559F",
                sender: D,
                receiver: A,
                amount: BigInt(6000000),
                destinationTag: 702,
            },
        ],
    },
    {
        label: "7. Multi-account Independent (B and D each pay A)",
        mode: "Independent",
        modeFlag: tfIndependent,
        outerTxid: "4F474EF77A8E1CF5221525A2C3BDDDA82C40D479D55EE68BFEAFD6DDF947DA67",
        submitter: THIRD_PARTY,
        outerFee: BigInt(6),
        blockTimestamp: 1789456930,
        ledger: 5326260,
        innerTypes: ["Payment", "Payment"],
        balanceDecreasingTxids: [
            // The outer Batch moves nothing but the fee its submitter paid.
            {
                txid: "4F474EF77A8E1CF5221525A2C3BDDDA82C40D479D55EE68BFEAFD6DDF947DA67",
                spender: THIRD_PARTY,
                spentAmount: BigInt(6),
            },
            {
                txid: "9FF58D110811160EC9D2BC90FEAE4534F29B5F67F738031213348CF95E046AD2",
                spender: B,
                spentAmount: BigInt(3000000),
            },
            {
                txid: "4504C30BB3FBFAA9AC4520326E84CA43D267157D8B625CA6EA58C7789CF68FF4",
                spender: D,
                spentAmount: BigInt(3000000),
            },
        ],
        innerPayments: [
            {
                label: "inner from B",
                txid: "9FF58D110811160EC9D2BC90FEAE4534F29B5F67F738031213348CF95E046AD2",
                sender: B,
                receiver: A,
                amount: BigInt(3000000),
                destinationTag: 801,
            },
            {
                label: "inner from D",
                txid: "4504C30BB3FBFAA9AC4520326E84CA43D267157D8B625CA6EA58C7789CF68FF4",
                sender: D,
                receiver: A,
                amount: BigInt(3000000),
                destinationTag: 802,
            },
        ],
    },
];

/** The outer Batch fields xrpl.js 2.14 does not model. */
interface BatchFields {
    Flags: number;
    RawTransactions: { RawTransaction: { TransactionType: string; Account: string; Flags: number } }[];
    BatchSigners?: { BatchSigner: { Account: string } }[];
}

describe(`XRP Batch transactions on devnet (${getTestFile(__filename)})`, function () {
    let client: MCC.XRP;

    before(function () {
        client = new MCC.XRP(XRPDevnetConnection);
    });

    for (const batch of BATCHES) {
        describe(batch.label, function () {
            describe("outer Batch transaction", function () {
                let transaction: XrpTransaction;

                before(async function () {
                    transaction = await client.getTransaction(batch.outerTxid);
                });

                it("should construct the transaction object", function () {
                    expect(transaction).to.be.instanceOf(XrpTransaction);
                });

                it("should correctly parse txid, stdTxid and hash", function () {
                    expect(transaction.txid).to.eq(batch.outerTxid);
                    expect(transaction.stdTxid).to.eq(batch.outerTxid);
                    expect(transaction.hash).to.eq(batch.outerTxid);
                });

                it("should correctly parse type as Batch", function () {
                    expect(transaction.type).to.eq("Batch");
                });

                it("should correctly parse unixTimestamp", function () {
                    expect(transaction.unixTimestamp).to.eq(batch.blockTimestamp);
                });

                it("should correctly parse fee", function () {
                    expect(transaction.fee).to.eq(batch.outerFee);
                });

                it("should have no memo, so the null payment reference", function () {
                    expect(transaction.reference).to.deep.eq([]);
                    expect(transaction.firstReference).to.eq(undefined);
                    expect(transaction.stdPaymentReference).to.eq(ZERO_BYTES_32);
                });

                it("should have no destinationTag", function () {
                    expect(transaction.destinationTag).to.eq(undefined);
                });

                it("should move no value beyond the fee paid by the submitter", function () {
                    expect(transaction.sourceAddresses).to.deep.eq([batch.submitter]);
                    expect(transaction.receivingAddresses).to.deep.eq([]);
                    const expectedSpent = [{ address: batch.submitter, amount: batch.outerFee }];
                    expect(AddressAmountEqual(transaction.spentAmounts, expectedSpent)).to.be.true;
                    expect(AddressAmountEqual(transaction.receivedAmounts, [])).to.be.true;
                });

                it("should return the realized amounts as intended amounts", function () {
                    const expectedSpent = [{ address: batch.submitter, amount: batch.outerFee }];
                    expect(AddressAmountEqual(transaction.intendedSpentAmounts, expectedSpent)).to.be.true;
                    expect(AddressAmountEqual(transaction.intendedReceivedAmounts, [])).to.be.true;
                });

                it("should correctly parse feeSignerTotalAmount", function () {
                    const expected = { address: batch.submitter, amount: batch.outerFee };
                    expect(singleAddressAmountEqual(transaction.feeSignerTotalAmount, expected)).to.be.true;
                });

                it("should correctly parse sourceAddressesRoot", function () {
                    expect(transaction.sourceAddressesRoot).to.eq(ROOT[batch.submitter]);
                });

                it("should not be a native payment", function () {
                    expect(transaction.isNativePayment).to.eq(false);
                    expect(transaction.currencyName).to.eq("");
                    expect(transaction.isAccountCreate).to.eq(false);
                });

                it("should correctly parse elementaryUnits", function () {
                    expect(transaction.elementaryUnits).to.eq(1000000);
                });

                it("should correctly parse successStatus", function () {
                    expect(transaction.successStatus).to.eq(TransactionSuccessStatus.SUCCESS);
                });

                it("should not get any payment summary", function () {
                    expect(transaction.paymentSummary({ inUtxo: 0n, outUtxo: 0n }).status).to.eq(
                        PaymentSummaryStatus.NotNativePayment
                    );
                    expect(transaction.xrpPaymentSummary().status).to.eq(PaymentSummaryStatus.NotNativePayment);
                    expect(transaction.paymentNonexistenceSummary().status).to.eq(
                        PaymentNonexistenceSummaryStatus.NotNativePayment
                    );
                });

                it("should get balanceDecreasingSummary for the submitter, for the fee only", function () {
                    const summary = transaction.balanceDecreasingSummary(standardAddressHash(batch.submitter));
                    expect(summary.status).to.eq(BalanceDecreasingSummaryStatus.Success);
                    expect(summary.response!.sourceAddress).to.eq(batch.submitter);
                    expect(summary.response!.spentAmount).to.eq(batch.outerFee);
                    expect(summary.response!.transactionHash).to.eq(batch.outerTxid);
                    expect(summary.response!.blockTimestamp).to.eq(batch.blockTimestamp);
                    expect(summary.response!.paymentReference).to.eq(ZERO_BYTES_32);
                    expect(summary.response!.transactionStatus).to.eq(TransactionSuccessStatus.SUCCESS);
                    expect(summary.response!.isFull).to.eq(true);
                });

                it("should not get balanceDecreasingSummary for any inner payee", function () {
                    for (const inner of batch.innerPayments) {
                        const summary = transaction.balanceDecreasingSummary(standardAddressHash(inner.receiver));
                        if (inner.receiver === batch.submitter) {
                            continue;
                        }
                        expect(summary.status).to.eq(BalanceDecreasingSummaryStatus.NoSourceAddress);
                    }
                });
            });

            for (const inner of batch.innerPayments) {
                describe(`${inner.label} — applied inner Payment`, function () {
                    let transaction: XrpTransaction;

                    before(async function () {
                        transaction = await client.getTransaction(inner.txid);
                    });

                    it("should construct the transaction object", function () {
                        expect(transaction).to.be.instanceOf(XrpTransaction);
                    });

                    it("should be addressed by its own hash, not the batch hash", function () {
                        expect(transaction.txid).to.eq(inner.txid);
                        expect(transaction.stdTxid).to.eq(inner.txid);
                        expect(transaction.hash).to.eq(inner.txid);
                        expect(transaction.txid).to.not.eq(batch.outerTxid);
                    });

                    it("should correctly parse type", function () {
                        expect(transaction.type).to.eq("Payment");
                    });

                    it("should share the block timestamp of the batch", function () {
                        expect(transaction.unixTimestamp).to.eq(batch.blockTimestamp);
                    });

                    it("should charge no fee, because the batch submitter paid it", function () {
                        expect(transaction.fee).to.eq(BigInt(0));
                    });

                    it("should correctly parse destinationTag", function () {
                        expect(transaction.destinationTag).to.eq(inner.destinationTag);
                    });

                    it("should have no memo, so the null payment reference", function () {
                        expect(transaction.reference).to.deep.eq([]);
                        expect(transaction.stdPaymentReference).to.eq(ZERO_BYTES_32);
                    });

                    it("should correctly parse source and receiving addresses", function () {
                        expect(transaction.sourceAddresses).to.deep.eq([inner.sender]);
                        expect(transaction.receivingAddresses).to.deep.eq([inner.receiver]);
                    });

                    it("should correctly parse sourceAddressesRoot", function () {
                        expect(transaction.sourceAddressesRoot).to.eq(ROOT[inner.sender]);
                    });

                    it("should spend and receive exactly the payment amount, with no fee component", function () {
                        const expectedSpent = [{ address: inner.sender, amount: inner.amount }];
                        const expectedReceived = [{ address: inner.receiver, amount: inner.amount }];
                        expect(AddressAmountEqual(transaction.spentAmounts, expectedSpent)).to.be.true;
                        expect(AddressAmountEqual(transaction.receivedAmounts, expectedReceived)).to.be.true;
                    });

                    it("should return the realized amounts as intended amounts", function () {
                        const expectedSpent = [{ address: inner.sender, amount: inner.amount }];
                        const expectedReceived = [{ address: inner.receiver, amount: inner.amount }];
                        expect(AddressAmountEqual(transaction.intendedSpentAmounts, expectedSpent)).to.be.true;
                        expect(AddressAmountEqual(transaction.intendedReceivedAmounts, expectedReceived)).to.be.true;
                    });

                    it("should report the inner account as fee signer, for the full amount it lost", function () {
                        // `feeSignerTotalAmount` returns the fee signer's entry in `spentAmounts`,
                        // which for an inner Batch transaction is the whole payment, not the (zero) fee.
                        const expected = { address: inner.sender, amount: inner.amount };
                        expect(singleAddressAmountEqual(transaction.feeSignerTotalAmount, expected)).to.be.true;
                    });

                    it("should be a native XRP payment", function () {
                        expect(transaction.isNativePayment).to.eq(true);
                        expect(transaction.currencyName).to.eq("XRP");
                        expect(transaction.elementaryUnits).to.eq(1000000);
                        expect(transaction.isAccountCreate).to.eq(false);
                    });

                    it("should correctly parse successStatus", function () {
                        expect(transaction.successStatus).to.eq(TransactionSuccessStatus.SUCCESS);
                    });

                    it("should get paymentSummary", function () {
                        const summary = transaction.paymentSummary({ inUtxo: 0n, outUtxo: 0n });
                        expect(summary.status).to.eq(PaymentSummaryStatus.Success);
                        const response = summary.response!;
                        expect(response.transactionHash).to.eq(inner.txid);
                        expect(response.blockTimestamp).to.eq(batch.blockTimestamp);
                        expect(response.sourceAddress).to.eq(inner.sender);
                        expect(response.sourceAddressHash).to.eq(standardAddressHash(inner.sender));
                        expect(response.sourceAddressesRoot).to.eq(ROOT[inner.sender]);
                        expect(response.receivingAddress).to.eq(inner.receiver);
                        expect(response.receivingAddressHash).to.eq(standardAddressHash(inner.receiver));
                        expect(response.spentAmount).to.eq(inner.amount);
                        expect(response.receivedAmount).to.eq(inner.amount);
                        expect(response.intendedSourceAmount).to.eq(inner.amount);
                        expect(response.intendedReceivingAddress).to.eq(inner.receiver);
                        expect(response.intendedReceivingAmount).to.eq(inner.amount);
                        expect(response.paymentReference).to.eq(ZERO_BYTES_32);
                        expect(response.transactionStatus).to.eq(TransactionSuccessStatus.SUCCESS);
                        expect(response.oneToOne).to.eq(true);
                        expect(response.toOne).to.eq(true);
                    });

                    it("should get xrpPaymentSummary with the destination tag", function () {
                        const summary = transaction.xrpPaymentSummary();
                        expect(summary.status).to.eq(PaymentSummaryStatus.Success);
                        const response = summary.response!;
                        expect(response.hasDestinationTag).to.eq(true);
                        expect(response.destinationTag).to.eq(inner.destinationTag);
                        expect(response.hasMemoData).to.eq(false);
                        expect(response.memoData).to.eq("");
                    });

                    it("should get paymentNonexistenceSummary", function () {
                        const summary = transaction.paymentNonexistenceSummary();
                        expect(summary.status).to.eq(PaymentNonexistenceSummaryStatus.Success);
                        const response = summary.response!;
                        expect(response.transactionHash).to.eq(inner.txid);
                        expect(response.receivingAddress).to.eq(inner.receiver);
                        expect(response.receivingAddressHash).to.eq(standardAddressHash(inner.receiver));
                        expect(response.receivedAmount).to.eq(inner.amount);
                        expect(response.intendedReceivingAmount).to.eq(inner.amount);
                        expect(response.paymentReference).to.eq(ZERO_BYTES_32);
                        expect(response.toOne).to.eq(true);
                    });

                    it("should get balanceDecreasingSummary for the inner sender", function () {
                        const summary = transaction.balanceDecreasingSummary(standardAddressHash(inner.sender));
                        expect(summary.status).to.eq(BalanceDecreasingSummaryStatus.Success);
                        expect(summary.response!.sourceAddress).to.eq(inner.sender);
                        expect(summary.response!.spentAmount).to.eq(inner.amount);
                        expect(summary.response!.transactionHash).to.eq(inner.txid);
                        expect(summary.response!.paymentReference).to.eq(ZERO_BYTES_32);
                        expect(summary.response!.transactionStatus).to.eq(TransactionSuccessStatus.SUCCESS);
                        expect(summary.response!.isFull).to.eq(true);
                    });

                    it("should not get balanceDecreasingSummary for the receiver", function () {
                        const summary = transaction.balanceDecreasingSummary(standardAddressHash(inner.receiver));
                        expect(summary.status).to.eq(BalanceDecreasingSummaryStatus.NoSourceAddress);
                    });

                    it("should reject a malformed source address indicator", function () {
                        const summary = transaction.balanceDecreasingSummary("not-a-bytes32");
                        expect(summary.status).to.eq(BalanceDecreasingSummaryStatus.NotValidSourceAddressFormat);
                    });
                });
            }
        });
    }

    describe("5. Mixed inner types — the AccountSet inner transaction", function () {
        const parentBatchID = "63A3F4AAD8F9FF8B3B6FFDAB67163B5EE6005982BA53A2353414C90993B41E84";
        let transaction: XrpTransaction;

        before(async function () {
            transaction = await client.getTransaction(ACCOUNT_SET_TXID);
        });

        it("should correctly parse type and parent batch", function () {
            expect(transaction.type).to.eq("AccountSet");
            const meta = transaction._data.result.meta as unknown as { ParentBatchID: string };
            expect(meta.ParentBatchID).to.eq(parentBatchID);
        });

        it("should move no value at all", function () {
            expect(transaction.fee).to.eq(BigInt(0));
            expect(transaction.sourceAddresses).to.deep.eq([]);
            expect(transaction.receivingAddresses).to.deep.eq([]);
            expect(AddressAmountEqual(transaction.spentAmounts, [])).to.be.true;
            expect(AddressAmountEqual(transaction.receivedAmounts, [])).to.be.true;
        });

        it("should have the null sourceAddressesRoot, since there are no source addresses", function () {
            expect(transaction.sourceAddressesRoot).to.eq(ZERO_BYTES_32);
        });

        it("should fall back to the transaction Account for feeSignerTotalAmount, at zero", function () {
            expect(singleAddressAmountEqual(transaction.feeSignerTotalAmount, { address: A, amount: BigInt(0) })).to.be
                .true;
        });

        it("should not be a native payment", function () {
            expect(transaction.isNativePayment).to.eq(false);
            expect(transaction.currencyName).to.eq("");
        });

        it("should not get any payment summary", function () {
            expect(transaction.paymentSummary({ inUtxo: 0n, outUtxo: 0n }).status).to.eq(
                PaymentSummaryStatus.NotNativePayment
            );
            expect(transaction.xrpPaymentSummary().status).to.eq(PaymentSummaryStatus.NotNativePayment);
            expect(transaction.paymentNonexistenceSummary().status).to.eq(
                PaymentNonexistenceSummaryStatus.NotNativePayment
            );
        });

        it("should get a zero-amount balanceDecreasingSummary for the account, via the fee signer fallback", function () {
            const summary = transaction.balanceDecreasingSummary(standardAddressHash(A));
            expect(summary.status).to.eq(BalanceDecreasingSummaryStatus.Success);
            expect(summary.response!.sourceAddress).to.eq(A);
            expect(summary.response!.spentAmount).to.eq(BigInt(0));
        });
    });

    describe("Batch accounting across the outer and inner transactions", function () {
        it("should account for the whole of a single-account batch only across all three hashes", async function () {
            const batch = BATCHES[0];
            const outer = await client.getTransaction(batch.outerTxid);
            const inner0 = await client.getTransaction(batch.innerPayments[0].txid);
            const inner1 = await client.getTransaction(batch.innerPayments[1].txid);

            const spentByA = (transaction: XrpTransaction) =>
                transaction.spentAmounts
                    .filter((addressAmount) => addressAmount.address === A)
                    .reduce((total, addressAmount) => total + addressAmount.amount, BigInt(0));

            expect(spentByA(outer)).to.eq(BigInt(4));
            expect(spentByA(inner0)).to.eq(BigInt(2000000));
            expect(spentByA(inner1)).to.eq(BigInt(3000000));
            expect(spentByA(outer) + spentByA(inner0) + spentByA(inner1)).to.eq(BigInt(5000004));
        });

        it("should keep the multi-account outer submitter separate from the inner payers", async function () {
            const batch = BATCHES[5];
            const outer = await client.getTransaction(batch.outerTxid);
            const innerFromC = await client.getTransaction(batch.innerPayments[0].txid);
            const innerFromD = await client.getTransaction(batch.innerPayments[1].txid);

            expect(outer.sourceAddresses).to.deep.eq([THIRD_PARTY]);
            expect(outer.balanceDecreasingSummary(standardAddressHash(C)).status).to.eq(
                BalanceDecreasingSummaryStatus.NoSourceAddress
            );
            expect(outer.balanceDecreasingSummary(standardAddressHash(D)).status).to.eq(
                BalanceDecreasingSummaryStatus.NoSourceAddress
            );

            expect(innerFromC.sourceAddresses).to.deep.eq([C]);
            expect(innerFromD.sourceAddresses).to.deep.eq([D]);
            expect(innerFromC.balanceDecreasingSummary(standardAddressHash(THIRD_PARTY)).status).to.eq(
                BalanceDecreasingSummaryStatus.NoSourceAddress
            );
            expect(innerFromD.balanceDecreasingSummary(standardAddressHash(THIRD_PARTY)).status).to.eq(
                BalanceDecreasingSummaryStatus.NoSourceAddress
            );
        });
    });

    describe("Balance decreasing", function () {
        const ALL_ACCOUNTS = [A, B, C, D, THIRD_PARTY];

        async function expectOnlySpenderDecreases(txid: string, spender: string, spentAmount: bigint) {
            const transaction = await client.getTransaction(txid);

            const summary = transaction.balanceDecreasingSummary(standardAddressHash(spender));
            expect(summary.status).to.eq(BalanceDecreasingSummaryStatus.Success);
            expect(summary.response!.sourceAddress).to.eq(spender);
            expect(summary.response!.sourceAddressIndicator).to.eq(standardAddressHash(spender));
            expect(summary.response!.spentAmount).to.eq(spentAmount);
            expect(summary.response!.transactionHash).to.eq(txid);
            expect(summary.response!.transactionStatus).to.eq(TransactionSuccessStatus.SUCCESS);
            expect(summary.response!.isFull).to.eq(true);

            for (const other of ALL_ACCOUNTS.filter((account) => account !== spender)) {
                expect(transaction.balanceDecreasingSummary(standardAddressHash(other)).status).to.eq(
                    BalanceDecreasingSummaryStatus.NoSourceAddress
                );
            }
        }

        it("should cover every ledger entry the seven batches produced, with no hash counted twice", function () {
            const txids = BATCHES.flatMap((batch) => batch.balanceDecreasingTxids.map((entry) => entry.txid));
            expect(txids.length).to.eq(20);
            expect(new Set(txids).size).to.eq(20);
        });

        for (const batch of BATCHES) {
            describe(batch.label, function () {
                for (const entry of batch.balanceDecreasingTxids) {
                    it(`${entry.txid.slice(0, 10)}… should prove ${entry.spentAmount} drops leaving its own spender`, async function () {
                        await expectOnlySpenderDecreases(entry.txid, entry.spender, entry.spentAmount);
                    });
                }
            });
        }
    });

    describe("Inner batch transactions are visible as ordinary ledger entries", function () {
        for (const batch of BATCHES) {
            it(`should list every transaction of the batch in ledger ${batch.ledger} — ${batch.label}`, async function () {
                const block = await client.getBlock(batch.ledger);
                const fullBlock = await client.getFullBlock(batch.ledger);

                const hashes = new Set(block.transactionIds);
                for (const entry of batch.balanceDecreasingTxids) {
                    expect(hashes.has(entry.txid)).to.eq(true);
                }

                const byHash = new Map(fullBlock.transactions.map((transaction) => [transaction.txid, transaction]));
                expect(byHash.get(batch.outerTxid)!.type).to.eq("Batch");
                for (const entry of batch.balanceDecreasingTxids) {
                    const transaction = byHash.get(entry.txid)!;
                    expect(transaction.balanceDecreasingSummary(standardAddressHash(entry.spender)).status).to.eq(
                        BalanceDecreasingSummaryStatus.Success
                    );
                }
            });
        }
    });
});
