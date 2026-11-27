// pnpm test test/XRP/batchTransaction.test.ts

import { expect } from "chai";
import * as fs from "fs";
import * as path from "path";
import {
    BalanceDecreasingSummaryStatus,
    PaymentNonexistenceSummaryStatus,
    PaymentSummaryStatus,
    TransactionSuccessStatus,
    XrpBlock,
    XrpFullBlock,
    XrpTransaction,
    ZERO_BYTES_32,
    standardAddressHash,
} from "../../src";
import { AddressAmountEqual, getTestFile, singleAddressAmountEqual } from "../testUtils";

/**
 * The batches were submitted on XRPL testnet (ledgers 32970-32986, before the
 * next periodic reset). Test networks get wiped, so every `tx` and `ledger` RPC
 * response the tests need is stored under `fixtures/batch/` exactly as rippled
 * returned it (API v1, the same request shape `XrpRpcImplementation` sends), and
 * `client` below serves them instead of a live node.
 */
const FIXTURES = path.join(__dirname, "fixtures", "batch");

function readFixture<T>(file: string): T {
    return JSON.parse(fs.readFileSync(path.join(FIXTURES, file), "utf8")) as T;
}

const client = {
    getTransaction: async (txid: string) => Promise.resolve(new XrpTransaction(readFixture(`tx_${txid}.json`))),
    getBlock: async (ledger: number) => Promise.resolve(new XrpBlock(readFixture(`ledger_${ledger}.json`))),
    getFullBlock: async (ledger: number) =>
        Promise.resolve(new XrpFullBlock(readFixture(`ledger_${ledger}_full.json`))),
};

// Accounts used by the testnet batches.
const A = "rB1iFSjc4nXxqTgXR3WWMrKx6aq6FKYYZL";
const B = "rDPC5VgtrATGVgeeNyLie7w58PaP7QfBLi";
const C = "rKnHMwqFijPxUbEvFHLcM5dCpKEpDmv3kU";
const D = "r9acjbk8aKEp9Xxz8nf6P2NWzCAGuQGrwo";
const THIRD_PARTY = "rh6NNEWxJ2NpA2v3925b6MqoW5WMDHQb5b";

const ROOT: Record<string, string> = {
    [A]: "0x2b839690b3092d1901ffef70043b9e73b436a7e9cc29517a6fc2c078e8c3b831",
    [B]: "0xb8ed87d1716828f39fb5e0b4042f9b4abdc0f3950f3da5bcbc7f83584031a7a8",
    [C]: "0x3d286eae7731cb5bb9be8146c436c6de187a46feb360134e15b1e5853e9e8ba7",
    [D]: "0x9ecbbb78bf6dd7b45257c727368d302e13429ab3f003f903e921cdf58653f4de",
    [THIRD_PARTY]: "0x2184cd435a5b3761d202bab41cc536b79c3cbcb928dde08cbb2a60bd6f7de750",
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
const ACCOUNT_SET_TXID = "871FA74BAA2A2D7877E07E4924023748754EC9FD1D05F5AB1A897E679260BDF9";

const BATCHES: BatchCase[] = [
    {
        label: "1. Single-account AllOrNothing",
        mode: "AllOrNothing",
        modeFlag: tfAllOrNothing,
        outerTxid: "21DBB4934CEA3C564750A02E8F93A6ABA3C6C3A863404A89F540CAD549D25384",
        submitter: A,
        outerFee: BigInt(48),
        blockTimestamp: 1795763550,
        ledger: 32970,
        innerTypes: ["Payment", "Payment"],
        balanceDecreasingTxids: [
            // The outer Batch moves nothing but the fee its submitter paid.
            {
                txid: "21DBB4934CEA3C564750A02E8F93A6ABA3C6C3A863404A89F540CAD549D25384",
                spender: A,
                spentAmount: BigInt(48),
            },
            {
                txid: "223C01D8150AEB0A492C1DB9488226E490733BEDBFEE369C4BE61A47F94A14D8",
                spender: A,
                spentAmount: BigInt(2000000),
            },
            {
                txid: "BC8FD23298C152FF20EC9C21CF7FB79714FDB86503DA2AF69FDB38A58C54E5E3",
                spender: A,
                spentAmount: BigInt(3000000),
            },
        ],
        innerPayments: [
            {
                label: "inner0",
                txid: "223C01D8150AEB0A492C1DB9488226E490733BEDBFEE369C4BE61A47F94A14D8",
                sender: A,
                receiver: B,
                amount: BigInt(2000000),
                destinationTag: 101,
            },
            {
                label: "inner1",
                txid: "BC8FD23298C152FF20EC9C21CF7FB79714FDB86503DA2AF69FDB38A58C54E5E3",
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
        outerTxid: "9DB735A964A6B774ACC16B30E36580EAF12E4A4D66EC2A2B0F0F8D46FA7B39EB",
        submitter: A,
        outerFee: BigInt(48),
        blockTimestamp: 1795763560,
        ledger: 32972,
        // Two inner transactions were submitted; OnlyOne applies the first that
        // succeeds, so only inner0 exists as a ledger entry.
        innerTypes: ["Payment", "Payment"],
        balanceDecreasingTxids: [
            // The outer Batch moves nothing but the fee its submitter paid.
            {
                txid: "9DB735A964A6B774ACC16B30E36580EAF12E4A4D66EC2A2B0F0F8D46FA7B39EB",
                spender: A,
                spentAmount: BigInt(48),
            },
            {
                txid: "BB5A98F225D0D28E6236B981FC7AFCA73614FFE85FCB802E033BB4A3BE2F88C3",
                spender: A,
                spentAmount: BigInt(2000000),
            },
        ],
        innerPayments: [
            {
                label: "inner0 (the only one applied)",
                txid: "BB5A98F225D0D28E6236B981FC7AFCA73614FFE85FCB802E033BB4A3BE2F88C3",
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
        outerTxid: "278F422B52C4CFDB55FCECA7A236CBBC05033FDE3845A732417F29B4D52257A4",
        submitter: A,
        outerFee: BigInt(48),
        blockTimestamp: 1795763570,
        ledger: 32975,
        innerTypes: ["Payment", "Payment"],
        balanceDecreasingTxids: [
            // The outer Batch moves nothing but the fee its submitter paid.
            {
                txid: "278F422B52C4CFDB55FCECA7A236CBBC05033FDE3845A732417F29B4D52257A4",
                spender: A,
                spentAmount: BigInt(48),
            },
            {
                txid: "CD576ABB209FD2948B5FD1A0DAE510C5D8E88F37789EB34F7F8C5FCC64BB6E25",
                spender: A,
                spentAmount: BigInt(2000000),
            },
            {
                txid: "1BA2CB14C12711866C8B4CF1690F7478DD73EC301762C9EE3F002434EC14BD19",
                spender: A,
                spentAmount: BigInt(3000000),
            },
        ],
        innerPayments: [
            {
                label: "inner0",
                txid: "CD576ABB209FD2948B5FD1A0DAE510C5D8E88F37789EB34F7F8C5FCC64BB6E25",
                sender: A,
                receiver: B,
                amount: BigInt(2000000),
                destinationTag: 301,
            },
            {
                label: "inner1",
                txid: "1BA2CB14C12711866C8B4CF1690F7478DD73EC301762C9EE3F002434EC14BD19",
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
        outerTxid: "D80D6E980EFC1C8CFAE026D72B8F23E92E8657BABC680AA493941D6FB64970DE",
        submitter: A,
        outerFee: BigInt(48),
        blockTimestamp: 1795763580,
        ledger: 32978,
        innerTypes: ["Payment", "Payment"],
        balanceDecreasingTxids: [
            // The outer Batch moves nothing but the fee its submitter paid.
            {
                txid: "D80D6E980EFC1C8CFAE026D72B8F23E92E8657BABC680AA493941D6FB64970DE",
                spender: A,
                spentAmount: BigInt(48),
            },
            {
                txid: "6F81944544195B45BB95B4694F86530B7457E444FC42668DC97619E78C804595",
                spender: A,
                spentAmount: BigInt(2000000),
            },
            {
                txid: "59F7F1589FCFDC6C26005BEBEF76CD2682AF283E95053A8D927F8E3D7A3DCF02",
                spender: A,
                spentAmount: BigInt(3000000),
            },
        ],
        innerPayments: [
            {
                label: "inner0",
                txid: "6F81944544195B45BB95B4694F86530B7457E444FC42668DC97619E78C804595",
                sender: A,
                receiver: B,
                amount: BigInt(2000000),
                destinationTag: 401,
            },
            {
                label: "inner1",
                txid: "59F7F1589FCFDC6C26005BEBEF76CD2682AF283E95053A8D927F8E3D7A3DCF02",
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
        outerTxid: "3345AB6BFC06250964675FD6469839D786BE865558640F925358AC10198B5F54",
        submitter: A,
        outerFee: BigInt(48),
        blockTimestamp: 1795763590,
        ledger: 32981,
        innerTypes: ["Payment", "AccountSet"],
        balanceDecreasingTxids: [
            // The outer Batch moves nothing but the fee its submitter paid.
            {
                txid: "3345AB6BFC06250964675FD6469839D786BE865558640F925358AC10198B5F54",
                spender: A,
                spentAmount: BigInt(48),
            },
            {
                txid: "23928C9FE2DA90019F8EE965B701BF2EE6E3F3670C69F484299CA8D5AC3E6341",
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
                txid: "23928C9FE2DA90019F8EE965B701BF2EE6E3F3670C69F484299CA8D5AC3E6341",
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
        outerTxid: "FF9739487156CCFA3DADC4A7641135C6E28CD1A3DD59A452124F74D7D1E3098E",
        submitter: THIRD_PARTY,
        outerFee: BigInt(72),
        blockTimestamp: 1795763601,
        ledger: 32984,
        innerTypes: ["Payment", "Payment"],
        balanceDecreasingTxids: [
            // The outer Batch moves nothing but the fee its submitter paid.
            {
                txid: "FF9739487156CCFA3DADC4A7641135C6E28CD1A3DD59A452124F74D7D1E3098E",
                spender: THIRD_PARTY,
                spentAmount: BigInt(72),
            },
            {
                txid: "4BF3AFC3491AF7F3A3AFC9E366DD372DDBE5245D5C4A6209BE03F4A01A801716",
                spender: C,
                spentAmount: BigInt(4000000),
            },
            {
                txid: "226AB966A23C42D1459E9355FB10BD7A4C00C87813644446F62452FBDF50E0B7",
                spender: D,
                spentAmount: BigInt(6000000),
            },
        ],
        innerPayments: [
            {
                label: "inner from C",
                txid: "4BF3AFC3491AF7F3A3AFC9E366DD372DDBE5245D5C4A6209BE03F4A01A801716",
                sender: C,
                receiver: A,
                amount: BigInt(4000000),
                destinationTag: 701,
            },
            {
                label: "inner from D",
                txid: "226AB966A23C42D1459E9355FB10BD7A4C00C87813644446F62452FBDF50E0B7",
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
        outerTxid: "7935E0DD87DBA1C8B068827CAA14D14214048E903F8CC78F8FD1894BAC62E284",
        submitter: THIRD_PARTY,
        outerFee: BigInt(72),
        blockTimestamp: 1795763610,
        ledger: 32986,
        innerTypes: ["Payment", "Payment"],
        balanceDecreasingTxids: [
            // The outer Batch moves nothing but the fee its submitter paid.
            {
                txid: "7935E0DD87DBA1C8B068827CAA14D14214048E903F8CC78F8FD1894BAC62E284",
                spender: THIRD_PARTY,
                spentAmount: BigInt(72),
            },
            {
                txid: "4AF63A19F7E26D83FFBECBA91B6E0E7228C1B07ECFB88E16928CBE7C9F2D9AB0",
                spender: B,
                spentAmount: BigInt(3000000),
            },
            {
                txid: "98DD6322E6D3540FDDC6A3FBEF79A0B819B9918EBAEC7A0F4DB0CE443323FC29",
                spender: D,
                spentAmount: BigInt(3000000),
            },
        ],
        innerPayments: [
            {
                label: "inner from B",
                txid: "4AF63A19F7E26D83FFBECBA91B6E0E7228C1B07ECFB88E16928CBE7C9F2D9AB0",
                sender: B,
                receiver: A,
                amount: BigInt(3000000),
                destinationTag: 801,
            },
            {
                label: "inner from D",
                txid: "98DD6322E6D3540FDDC6A3FBEF79A0B819B9918EBAEC7A0F4DB0CE443323FC29",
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

describe(`XRP Batch transactions (${getTestFile(__filename)})`, function () {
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
        const parentBatchID = "3345AB6BFC06250964675FD6469839D786BE865558640F925358AC10198B5F54";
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

            expect(spentByA(outer)).to.eq(BigInt(48));
            expect(spentByA(inner0)).to.eq(BigInt(2000000));
            expect(spentByA(inner1)).to.eq(BigInt(3000000));
            expect(spentByA(outer) + spentByA(inner0) + spentByA(inner1)).to.eq(BigInt(5000048));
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
