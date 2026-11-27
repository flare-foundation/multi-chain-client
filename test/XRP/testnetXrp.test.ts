import { expect } from "chai";
import * as fs from "fs";
import * as path from "path";
import { TransactionMetadata } from "xrpl";
import { MCC, TransactionSuccessStatus, retry } from "../../src";
import { XrpTransaction } from "../../src/base-objects";
import { IXrpGetTransactionRes } from "../../src/types/xrpTypes";

const XRPMccConnection = {
    url: process.env.XRP_URL || "https://s1.ripple.com:51234",
    username: process.env.XRP_USERNAME || "",
    password: process.env.XRP_PASSWORD || "",
};

describe("XRP testnet client tests", () => {
    let client: MCC.XRP;

    before(function () {
        client = new MCC.XRP(XRPMccConnection);
    });

    describe("Should be able to get block height", function () {
        it(`Should be able to get block height `, async () => {
            const height = await retry("XRP.getBlockHeight", () => client.getBlockHeight());
            expect(height).to.be.greaterThan(70_000_000);
        });
    });

    describe("Basic functionalities", function () {
        it("Should return block if exists", async () => {
            const n = 69453782;
            const block = await retry("XRP.getBlock", () => client.getBlock(n));
            if (block) {
                expect(block.number).to.equal(n);
            }
        });

        it("Should return InvalidBlock if block does not exist", async () => {
            let n = 85_000_0000;
            let block = client.getBlock(n);
            await expect(block).to.be.rejectedWith("InvalidBlock");
            n *= 100;
            block = client.getBlock(n);
            await expect(block).to.be.rejectedWith("InvalidBlock");
        });

        it("Should return transaction if exists", async () => {
            const txResponse = await retry("XRP.getTransaction", () =>
                client.getTransaction("0x0569969AFDAF91BFCFF709D49FE23DD5656335AFD0A3879C03C8EFADEF83A0C2")
            );
            expect(txResponse).to.not.equal(null);
        });

        it("Should return null if transaction does not exist", async () => {
            const txResponse = client.getTransaction(
                "0669969AFDAF91BFCFF709D49FE23DD5656335AFD0A3879C03C8EFADEF83A0C2"
            );
            await expect(txResponse).to.be.rejectedWith("InvalidTransaction");
        });
    });

    describe("DomainID-driven tecNO_PERMISSION classification (testnet)", function () {
        // XRP -> XRP Payment from a plain-funded sender to a plain-funded receiver,
        // carrying a random DomainID that no PermissionedDomain object exists for.
        // rippled returns tecNO_PERMISSION (Payment.cpp:391-397); MCC must report
        // SENDER_FAILURE because only the sender can attach sfDomainID.
        // Submitted on testnet (ledger 32988). Testnet gets reset, so the `tx` RPC
        // response is stored in fixtures/domainIdNoPermission.json.
        const txid = "91AED464A79A5832F79309B83AE80AFE60F73DB4A61089D5D338ADEB71EB38DA";
        let transaction: XrpTransaction;

        before(function () {
            const raw = fs.readFileSync(path.join(__dirname, "fixtures", "domainIdNoPermission.json"), "utf8");
            transaction = new XrpTransaction(JSON.parse(raw) as IXrpGetTransactionRes);
        });

        it("Fetches the transaction", function () {
            expect(transaction.txid).to.eq(txid);
        });

        it("Has TransactionResult = tecNO_PERMISSION", function () {
            const meta = transaction._data.result.meta as TransactionMetadata;
            expect(meta.TransactionResult).to.eq("tecNO_PERMISSION");
        });

        it("Carries sfDomainID on the transaction", function () {
            const txData = transaction._data.result as { DomainID?: string };
            expect(txData.DomainID).to.be.a("string");
        });

        it("Classifies as SENDER_FAILURE", function () {
            expect(transaction.successStatus).to.eq(TransactionSuccessStatus.SENDER_FAILURE);
        });
    });
});
