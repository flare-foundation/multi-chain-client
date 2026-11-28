// pnpm test test/XRP/transactionParsing.test.ts

import { expect } from "chai";
import * as fs from "fs";
import * as path from "path";
import {
    BalanceDecreasingSummaryStatus,
    TransactionSuccessStatus,
    XrpTransaction,
    standardAddressHash,
} from "../../src";
import { IXrpGetTransactionRes } from "../../src/types/xrpTypes";
import { AddressAmountEqual, getTestFile } from "../testUtils";

function loadFixture(dir: string, name: string): IXrpGetTransactionRes {
    const raw = fs.readFileSync(path.join(__dirname, "fixtures", dir, `${name}.json`), "utf8");
    return JSON.parse(raw) as IXrpGetTransactionRes;
}

function withResult(res: IXrpGetTransactionRes, transactionResult: string): IXrpGetTransactionRes {
    const copy = structuredClone(res);
    (copy.result.meta as { TransactionResult: string }).TransactionResult = transactionResult;
    return copy;
}

const activated = { applyPendingFixes: true };

describe(`XRP transaction rules option (${getTestFile(__filename)})`, function () {
    describe("result codes unknown to mcc", function () {
        const failed = loadFixture("parsing", "ammWithdrawAll");

        for (const code of [
            "tecNO_DELEGATE_PERMISSION",
            "tecNO_SPONSOR_PERMISSION",
            "tecBAD_PROOF",
            "tecBYTECODE_REJECTED",
            "tecOUT_OF_GAS",
            "tecSOME_FUTURE_CODE",
        ]) {
            it(`${code} throws by default and is a sender failure with the option`, function () {
                expect(() => new XrpTransaction(withResult(failed, code)).successStatus).to.throw();
                expect(new XrpTransaction(withResult(failed, code), activated).successStatus).to.eq(
                    TransactionSuccessStatus.SENDER_FAILURE
                );
            });
        }

        it("an unknown result class throws with the option", function () {
            expect(() => new XrpTransaction(withResult(failed, "tyxSOMETHING"), activated).successStatus).to.throw();
        });
    });

    describe("deleted AccountRoot without a previous balance (testnet AMMWithdraw that deletes the AMM)", function () {
        const FEE_PAYER = "rGwwPUhgGcPkqYc7r5ykZYTBreJe9RucrN";
        const res = loadFixture("parsing", "ammWithdrawAll");

        it("throws by default", function () {
            expect(() => new XrpTransaction(res).spentAmounts).to.throw();
        });

        it("a deleted account with a previous balance is still counted with the option", function () {
            const copy = structuredClone(res);
            const meta = copy.result.meta as unknown as { AffectedNodes: Record<string, Record<string, unknown>>[] };
            const deleted = meta.AffectedNodes.find((node) => node.DeletedNode !== undefined)!.DeletedNode;
            const finalFields = deleted.FinalFields as { Account: string };
            deleted.PreviousFields = { Balance: "1000" };
            const tx = new XrpTransaction(copy, activated);
            expect(
                AddressAmountEqual(tx.spentAmounts, [
                    { address: FEE_PAYER, amount: 50_000_000n },
                    { address: finalFields.Account, amount: 1000n },
                ])
            ).to.eq(true);
        });

        it("is skipped with the option", function () {
            const tx = new XrpTransaction(res, activated);
            expect(AddressAmountEqual(tx.spentAmounts, [{ address: FEE_PAYER, amount: 50_000_000n }])).to.eq(true);
            const summary = tx.balanceDecreasingSummary(standardAddressHash(FEE_PAYER));
            expect(summary.status).to.eq(BalanceDecreasingSummaryStatus.Success);
            expect(summary.response!.spentAmount).to.eq(50_000_000n);
        });
    });
});
