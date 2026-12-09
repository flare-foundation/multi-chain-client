import { Payment, PaymentFlags } from "xrpl";
import { Memo } from "xrpl/dist/npm/models/common";
import { DeletedNode, isCreatedNode, isDeletedNode, isModifiedNode } from "xrpl/dist/npm/models/transactions/metadata";
import { TransactionSuccessStatus } from "../../types/genericMccTypes";
import {
    IXrpGetTransactionRes,
    XrpTransactionStatusPrefixes,
    XrpTransactionStatusTec,
    XrpTransactionTypeUnion,
} from "../../types/xrpTypes";
import { XRP_MDU, XRP_NATIVE_TOKEN_NAME, XRP_UTD } from "../../utils/constants";
import { ZERO_BYTES_32, isValidBytes32Hex, prefix0x, standardAddressHash, unPrefix0x } from "../../utils/utils";
import {
    AddressAmount,
    BalanceDecreasingSummaryResponse,
    BalanceDecreasingSummaryStatus,
    PaymentNonexistenceSummaryResponse,
    PaymentNonexistenceSummaryStatus,
    PaymentSummaryProps,
    PaymentSummaryResponse,
    PaymentSummaryStatus,
    TransactionBase,
    XrpPaymentSummaryResponse,
} from "../TransactionBase";

export interface XrpTransactionOptions {
    /**
     * Temporary: applies parsing updates that change results, so a caller can switch them on from an
     * activation time. A later release makes them the default.
     */
    applyPendingFixes?: boolean;
}

// Flag of a transaction inside a Batch. Such a transaction pays no fee.
const TF_INNER_BATCH_TXN = 0x40000000;

function hasPreviousBalance(node: DeletedNode): boolean {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any, @typescript-eslint/no-unsafe-member-access
    return (node.DeletedNode as any).PreviousFields?.Balance !== undefined;
}

// @Managed()

export class XrpTransaction extends TransactionBase<IXrpGetTransactionRes> {
    private readonly applyPendingFixes: boolean;

    constructor(data: IXrpGetTransactionRes, options: XrpTransactionOptions = {}) {
        super(data);
        this.applyPendingFixes = options.applyPendingFixes ?? false;
    }

    private get hasDelegateOrSponsor(): boolean {
        const tx = this.data.result as { Delegate?: unknown; Sponsor?: unknown };
        return tx.Delegate !== undefined || tx.Sponsor !== undefined;
    }

    private get isInnerBatchTransaction(): boolean {
        return ((this.data.result.Flags as number) & TF_INNER_BATCH_TXN) !== 0;
    }

    protected get data(): IXrpGetTransactionRes {
        return this.privateData;
    }

    public get txid(): string {
        return this.hash;
    }

    public get stdTxid(): string {
        return this.txid;
    }

    public get hash(): string {
        return this.data.result.hash;
    }

    public get reference(): (string | undefined)[] {
        if (this.data.result.Memos) {
            return this.data.result.Memos.map((memoObj: Memo) => {
                return memoObj.Memo.MemoData;
            });
        }
        return [];
    }

    public get stdPaymentReference(): string {
        // Do NOT ASCII-decode raw memo bytes — diverges from the XRP indexer
        // and can produce contradictory FDC attestations.
        if (this.reference.length !== 1) {
            return ZERO_BYTES_32;
        }
        const firstReference = this.reference[0];
        if (firstReference === undefined) {
            return ZERO_BYTES_32;
        }

        const paymentReference = prefix0x(firstReference);
        if (isValidBytes32Hex(paymentReference)) {
            return paymentReference;
        }
        return ZERO_BYTES_32;
    }

    public get destinationTag(): number | undefined {
        return (this.data.result as Payment).DestinationTag;
    }

    public get unixTimestamp(): number {
        return (
            XRP_UTD +
            // eslint-disable-next-line @typescript-eslint/ban-ts-comment
            // @ts-ignore
            this.data.result.date
        );
    }

    public get sourceAddresses(): string[] {
        const sourceAddresses: string[] = [];
        for (const addAmm of this.spentAmounts) {
            if (addAmm.address) {
                sourceAddresses.push(addAmm.address);
            }
        }
        return sourceAddresses;
    }

    public get receivingAddresses(): string[] {
        const receivingAddresses: string[] = [];
        for (const addAmm of this.receivedAmounts) {
            if (addAmm.address) {
                receivingAddresses.push(addAmm.address);
            }
        }
        return receivingAddresses;
    }

    public get fee(): bigint {
        /* istanbul ignore if */
        if (!this.data.result.Fee) {
            return BigInt(0);
        }
        return BigInt(this.data.result.Fee);
    }

    public get feeSignerTotalAmount(): AddressAmount {
        const spentAmounts = this.spentAmounts;
        // Check if signer is already in source amounts
        const feeSigner = this.data.result.Account;
        for (const spentAmount of spentAmounts) {
            if (spentAmount.address === feeSigner) {
                return spentAmount;
            }
        }
        // Check if singer got positive amount
        const receivedAmounts = this.receivedAmounts;
        for (const receivedAmount of receivedAmounts) {
            if (receivedAmount.address === feeSigner) {
                const { amount, ...rest } = receivedAmount;
                return {
                    amount: -amount,
                    ...rest,
                };
            }
        }
        // You cash a check for exactly fee amount
        return {
            amount: BigInt(0),
            address: feeSigner,
        };
    }

    public get spentAmounts(): AddressAmount[] {
        if (typeof this.data.result.meta === "string" || !this.data.result.meta) {
            throw new Error("Transaction meta is not available thus spent amounts cannot be calculated");
        }
        const spendAmounts: AddressAmount[] = [];
        for (const node of this.data.result.meta.AffectedNodes) {
            if (isModifiedNode(node)) {
                if (
                    node.ModifiedNode.LedgerEntryType === "AccountRoot" &&
                    node.ModifiedNode.FinalFields &&
                    node.ModifiedNode.PreviousFields &&
                    node.ModifiedNode.FinalFields.Account &&
                    node.ModifiedNode.FinalFields.Balance &&
                    node.ModifiedNode.PreviousFields.Balance
                ) {
                    // TODO: this is due to xrpl.js lib mistakes
                    const diff =
                        BigInt(node.ModifiedNode.FinalFields.Balance as string) -
                        BigInt(node.ModifiedNode.PreviousFields.Balance as string);
                    if (diff < BigInt(0)) {
                        spendAmounts.push({
                            address: node.ModifiedNode.FinalFields.Account as string,
                            amount: -diff,
                        });
                    }
                }
            }
            if (isCreatedNode(node)) {
                // TODO: check if true
                // Created node can't affect spend amounts
            }
            if (isDeletedNode(node)) {
                if (this.applyPendingFixes && !hasPreviousBalance(node)) {
                    // The transaction did not change this account's balance.
                    continue;
                }
                if (node.DeletedNode.LedgerEntryType === "AccountRoot" && "PreviousFields" in node.DeletedNode) {
                    if (node.DeletedNode.FinalFields && node.DeletedNode.FinalFields.Account) {
                        if (node.DeletedNode.FinalFields.Balance) {
                            // TODO: this is due to xrpl.js lib mistakes

                            const diff =
                                BigInt(node.DeletedNode.FinalFields.Balance as string) -
                                // eslint-disable-next-line @typescript-eslint/no-explicit-any, @typescript-eslint/no-unsafe-member-access
                                BigInt((node.DeletedNode as any).PreviousFields.Balance as string);
                            if (diff < BigInt(0)) {
                                spendAmounts.push({
                                    address: node.DeletedNode.FinalFields.Account as string,
                                    amount: -diff,
                                });
                            }
                        } else {
                            // TODO: this is due to xrpl.js lib mistakes
                            // eslint-disable-next-line @typescript-eslint/no-explicit-any, @typescript-eslint/no-unsafe-member-access
                            const diff = BigInt((node.DeletedNode as any).PreviousFields.Balance as string);
                            if (diff > BigInt(0)) {
                                spendAmounts.push({
                                    address: node.DeletedNode.FinalFields.Account as string,
                                    amount: diff,
                                });
                            }
                        }
                    }
                }
            }
        }
        return spendAmounts;
    }

    public get intendedSpentAmounts(): AddressAmount[] {
        if (this.successStatus === TransactionSuccessStatus.SUCCESS) {
            return this.spentAmounts;
        }
        switch (this.type) {
            case "Payment": {
                const payment = this.data.result as Payment;
                if (this.isNativePayment) {
                    // isNativePayment guarantees payment.Amount is a string.
                    return [
                        {
                            address: payment.Account,
                            amount: BigInt(payment.Amount as string) + this.fee,
                        },
                    ];
                }
                // Token transfer or cross-currency payment
                return [
                    {
                        address: payment.Account,
                        amount: this.fee,
                    },
                ];
            }
            default:
                // TODO: what should be returned here?
                throw new Error(`Intended spend amounts for transaction type ${this.type} are not implemented`);
        }
    }

    public get receivedAmounts(): AddressAmount[] {
        if (typeof this.data.result.meta === "string" || !this.data.result.meta) {
            throw new Error("Transaction meta is not available thus received amounts cannot be calculated");
        }
        const receivedAmounts: AddressAmount[] = [];
        for (const node of this.data.result.meta.AffectedNodes) {
            if (isModifiedNode(node)) {
                if (
                    node.ModifiedNode.LedgerEntryType === "AccountRoot" &&
                    node.ModifiedNode.FinalFields &&
                    node.ModifiedNode.PreviousFields &&
                    node.ModifiedNode.FinalFields.Account &&
                    node.ModifiedNode.FinalFields.Balance &&
                    node.ModifiedNode.PreviousFields.Balance
                ) {
                    // TODO: this is due to xrpl.js lib mistakes
                    const diff =
                        BigInt(node.ModifiedNode.FinalFields.Balance as string) -
                        BigInt(node.ModifiedNode.PreviousFields.Balance as string);
                    if (diff > BigInt(0)) {
                        receivedAmounts.push({
                            address: node.ModifiedNode.FinalFields.Account as string,
                            amount: diff,
                        });
                    }
                }
            } else if (isCreatedNode(node)) {
                if (
                    node.CreatedNode.LedgerEntryType === "AccountRoot" &&
                    node.CreatedNode.NewFields &&
                    node.CreatedNode.NewFields.Account
                ) {
                    if (node.CreatedNode.NewFields.Balance) {
                        receivedAmounts.push({
                            address: node.CreatedNode.NewFields.Account as string,
                            amount: BigInt(node.CreatedNode.NewFields.Balance as string),
                        });
                    }
                }
            } else if (isDeletedNode(node)) {
                // TODO: check if true
                // Created node can't affect spend amounts
            }
        }
        return receivedAmounts;
    }

    public get intendedReceivedAmounts(): AddressAmount[] {
        if (this.successStatus === TransactionSuccessStatus.SUCCESS) {
            return this.receivedAmounts;
        }
        switch (this.type) {
            case "Payment": {
                const payment = this.data.result as Payment;

                if (this.isNativePayment) {
                    // isNativePayment guarantees payment.Amount is a string.
                    return [
                        {
                            address: payment.Destination,
                            amount: BigInt(payment.Amount as string),
                        },
                    ];
                }
                // Token transfer or cross-currency payment was intended
                return [];
            }
            default:
                throw new Error(`Intended received amounts for transaction type ${this.type} are not implemented`);
        }
    }

    public get type(): XrpTransactionTypeUnion {
        return this.data.result.TransactionType;
    }

    public get isNativePayment(): boolean {
        // Mirrors rippled's `xrpDirect` in Payment::preflight: a payment is
        // native XRP-to-XRP only when both the delivered amount and the
        // (effective) source amount are native XRP. In xrpl.js serialization
        // XRP amounts are strings (drops) and IOU amounts are objects.
        if (this.type !== "Payment") {
            return false;
        }
        if (this.applyPendingFixes && this.hasDelegateOrSponsor) {
            return false;
        }
        const payment = this.data.result as Payment;
        // Destination must receive XRP.
        if (typeof payment.Amount !== "string") {
            return false;
        }
        // Source must send XRP. If SendMax is present and is an
        // IssuedCurrencyAmount, the sender debits an IOU even though the
        // destination receives XRP (cross-currency via paths/DEX).
        if (payment.SendMax !== undefined && typeof payment.SendMax !== "string") {
            return false;
        }
        // Defense-in-depth: rippled rejects an XRP-direct Payment carrying
        // `tfPartialPayment` at preflight as `temBAD_SEND_XRP_PARTIAL`, so a
        // validated-ledger transaction reaching this branch cannot have the
        // flag set. Reject it explicitly anyway so the invariant is enforced
        // locally and callers can rely on `payment.Amount` being the
        // delivered amount (rather than a cap).
        const flags = payment.Flags;
        if (typeof flags === "number" && (flags & PaymentFlags.tfPartialPayment) !== 0) {
            return false;
        }
        if (typeof flags === "object" && flags !== null && flags.tfPartialPayment === true) {
            return false;
        }
        return true;
    }

    // Lossy label: "XRP" / IOU `currency` (3-char or 40-hex, verbatim) /
    // MPT `mpt_issuance_id` (48-hex) / "" for non-Payment.
    // Issuer is dropped — two issuers minting "USD" collapse to one label;
    // use a future `tokenIdentifier` getter for identity.
    // Partial-payment caveat: `Amount` is the attempted delivery, so
    // cross-currency partial payments can deliver a different currency
    // (see `meta.delivered_amount`). Use `isNativePayment` for XRP-to-XRP.
    public get currencyName(): string {
        if (this.type !== "Payment") {
            return "";
        }
        const amount = (this.data.result as Payment).Amount;
        if (typeof amount === "string") {
            return XRP_NATIVE_TOKEN_NAME;
        }
        // MPT detected structurally — xrpl 2.14 types don't model it but
        // rippled can still deliver MPT amounts.
        const mptId = (amount as { mpt_issuance_id?: unknown }).mpt_issuance_id;
        if (typeof mptId === "string") {
            return mptId;
        }
        return amount.currency;
    }

    public get elementaryUnits(): number {
        // TODO this is dependent on currency we are using
        return XRP_MDU;
    }

    public get successStatus(): TransactionSuccessStatus {
        if (typeof this.data.result.meta === "string" || !this.data.result.meta) {
            throw new Error("Transaction meta is not available thus transaction status cannot be extracted");
        }
        const result = this.data.result.meta.TransactionResult;
        if (typeof result !== "string" || result.length < 3) {
            throw new Error(`Unexpected TransactionResult value: ${String(result)}`);
        }
        const prefix = result.slice(0, 3) as XrpTransactionStatusPrefixes;
        // TODO: update
        // about statuses https://xrpl.org/transaction-results.html
        switch (prefix) {
            case "tes": // SUCCESS - Transaction was applied. Only final in a validated ledger.
                return TransactionSuccessStatus.SUCCESS;
            case "tec": {
                // FAILED - Transaction failed, and only the fee was charged. Only final in a validated ledger.
                const resultTec = result as XrpTransactionStatusTec;
                switch (resultTec) {
                    case "tecDST_TAG_NEEDED": //can be perceived as sender's fault if destination tag was specified
                    case "tecNO_DST":
                    case "tecNO_DST_INSUF_XRP":
                        return TransactionSuccessStatus.RECEIVER_FAILURE;
                    case "tecNO_PERMISSION": {
                        // tecNO_PERMISSION is returned from multiple sites in rippled's
                        // Payment transactor under a single result code. For XRP→XRP
                        // Payments it can be reached from:
                        //   1. tx carries sfDomainID and either endpoint is not in the
                        //      named PermissionedDomain (Payment.cpp:391-397) —
                        //      sender-fault: only the sender can attach DomainID
                        //   2. dst has lsfDepositAuth set and sender lacks DepositPreauth
                        //      (CredentialHelpers.cpp:382 via Payment.cpp:664) —
                        //      receiver-fault: only the receiver can set the flag
                        // Disambiguate using the only on-tx signal: presence of DomainID.
                        const hasDomainID = (this.data.result as { DomainID?: unknown }).DomainID != null;
                        return hasDomainID
                            ? TransactionSuccessStatus.SENDER_FAILURE
                            : TransactionSuccessStatus.RECEIVER_FAILURE;
                    }
                    case "tecCANT_ACCEPT_OWN_NFTOKEN_OFFER":
                    case "tecCLAIM": //unsure
                    case "tecCRYPTOCONDITION_ERROR":
                    case "tecDIR_FULL": //technically receivers fault, but so far irrelevant
                    case "tecDUPLICATE":
                    case "tecEXPIRED":
                    case "tecFAILED_PROCESSING": //unsure
                    case "tecFROZEN":
                    case "tecHAS_OBLIGATIONS":
                    case "tecINSUF_RESERVE_LINE":
                    case "tecINSUF_RESERVE_OFFER":
                    case "tecINSUFF_FEE":
                    case "tecINSUFFICIENT_FUNDS": //can be receivers fault, bu so far irrelevant
                    case "tecINSUFFICIENT_PAYMENT":
                    case "tecINSUFFICIENT_RESERVE":
                    case "tecINTERNAL": //unsure
                    case "tecINVARIANT_FAILED": //unsure
                    case "tecKILLED":
                    case "tecMAX_SEQUENCE_REACHED":
                    case "tecNEED_MASTER_KEY":
                    case "tecNFTOKEN_BUY_SELL_MISMATCH":
                    case "tecNFTOKEN_OFFER_TYPE_MISMATCH":
                    case "tecNO_ALTERNATIVE_KEY":
                    case "tecNO_AUTH": //can be receivers fault, but so far irrelevant
                    case "tecNO_ENTRY":
                    case "tecNO_ISSUER":
                    case "tecNO_LINE":
                    case "tecNO_LINE_INSUF_RESERVE":
                    case "tecNO_LINE_REDUNDANT":
                    case "tecNO_REGULAR_KEY":
                    case "tecNO_SUITABLE_NFTOKEN_PAGE":
                    case "tecNO_TARGET":
                    case "tecOBJECT_NOT_FOUND":
                    case "tecOVERSIZE": //unsure
                    case "tecOWNERS":
                    case "tecPATH_DRY": //can be receivers fault, but so far irrelevant
                    case "tecPATH_PARTIAL":
                    case "tecTOO_SOON":
                    case "tecUNFUNDED":
                    case "tecUNFUNDED_ADD":
                    case "tecUNFUNDED_PAYMENT":
                    case "tecUNFUNDED_OFFER":
                    case "tecUNFUNDED_AMM": // AMM amendment
                    case "tecAMM_BALANCE":
                    case "tecAMM_FAILED":
                    case "tecAMM_INVALID_TOKENS":
                    case "tecAMM_EMPTY":
                    case "tecAMM_NOT_EMPTY":
                    case "tecAMM_ACCOUNT":
                    case "tecINCOMPLETE":
                    case "tecEMPTY_DID": // DID amendment
                    case "tecINVALID_UPDATE_TIME":
                    // XChain bridge amendment — sender-side: bad params, wrong chain,
                    // premature claim, or bridge op the sender shouldn't have attempted.
                    // falls through
                    case "tecXCHAIN_BAD_TRANSFER_ISSUE":
                    case "tecXCHAIN_NO_CLAIM_ID":
                    case "tecXCHAIN_BAD_CLAIM_ID":
                    case "tecXCHAIN_CLAIM_NO_QUORUM":
                    case "tecXCHAIN_PROOF_UNKNOWN_KEY":
                    case "tecXCHAIN_CREATE_ACCOUNT_NONXRP_ISSUE":
                    case "tecXCHAIN_WRONG_CHAIN":
                    case "tecXCHAIN_REWARD_MISMATCH":
                    case "tecXCHAIN_NO_SIGNERS_LIST":
                    case "tecXCHAIN_SENDING_ACCOUNT_MISMATCH":
                    case "tecXCHAIN_INSUFF_CREATE_AMOUNT":
                    case "tecXCHAIN_ACCOUNT_CREATE_PAST":
                    case "tecXCHAIN_ACCOUNT_CREATE_TOO_MANY":
                    case "tecXCHAIN_PAYMENT_FAILED":
                    case "tecXCHAIN_SELF_COMMIT":
                    case "tecXCHAIN_BAD_PUBLIC_KEY_ACCOUNT_PAIR":
                    case "tecXCHAIN_CREATE_ACCOUNT_DISABLED":
                    // Oracle / PriceOracle amendment — sender's params reference
                    // unknown pair or malformed array.
                    // falls through
                    case "tecTOKEN_PAIR_NOT_FOUND":
                    case "tecARRAY_EMPTY":
                    case "tecARRAY_TOO_LARGE":
                    case "tecLOCKED": //can be receivers fault, but so far irrelevant
                    case "tecBAD_CREDENTIALS":
                    case "tecWRONG_ASSET":
                    case "tecLIMIT_EXCEEDED":
                    case "tecPSEUDO_ACCOUNT": //destination being a pseudo-account, but follow conservative convention
                    case "tecPRECISION_LOSS":
                        return TransactionSuccessStatus.SENDER_FAILURE;
                    default:
                        // exhaustive switch guard: if a compile time error appears here, you have forgotten one of the cases

                        ((_: never): void => {})(resultTec);
                        if (this.applyPendingFixes) {
                            // A tec code this version does not list: the transaction failed and only the fee was charged.
                            return TransactionSuccessStatus.SENDER_FAILURE;
                        }
                }
                break;
            }
            case "tef":
                // FAILED - The transaction cannot be applied to the server's current (in-progress) ledger or any later one. It may have already been applied, or the condition of the ledger makes it impossible to apply in the future.
                return TransactionSuccessStatus.SENDER_FAILURE;
            case "tel":
                // LOCAL_ERROR - The transaction was not applied. The transaction was not applied to the ledger because it failed local checks, such as a bad signature or an unavailable fee level.
                return TransactionSuccessStatus.SENDER_FAILURE;
            case "tem":
                // MALFORMED - The transaction was not applied. The transaction was not applied to the ledger because it was malformed in some way, such as a bad signature or an unavailable fee level.
                return TransactionSuccessStatus.SENDER_FAILURE;
            case "ter":
                // FAILED_PROCESSING - The transaction was not applied. The transaction was not applied to the ledger because it failed to meet some other constraint imposed by the server.
                return TransactionSuccessStatus.SENDER_FAILURE;
            default:
                // exhaustive switch guard: if a compile time error appears here, you have forgotten one of the cases

                ((_: never): void => {})(prefix);
        }
        throw new Error(`Unexpected transaction status prefix found ${prefix}`);
    }

    public paymentSummary(props: PaymentSummaryProps): PaymentSummaryResponse {
        if (this.isNativePayment) {
            // Is native transfer
            // Successful transaction of type payment always only one source and one receiving address
            if (
                this.successStatus === TransactionSuccessStatus.SUCCESS &&
                (this.spentAmounts.length !== 1 || this.receivedAmounts.length !== 1)
            ) {
                return {
                    status: PaymentSummaryStatus.UnexpectedNumberOfParticipants,
                };
            }
            let spendAmount = this.spentAmounts[0];
            if (this.applyPendingFixes && spendAmount === undefined && this.isInnerBatchTransaction) {
                // A failed inner Batch payment changes no balance, so its Account spent nothing.
                spendAmount = { address: this.data.result.Account, amount: BigInt(0) };
            }
            const receiveAmount = this.receivedAmounts[0];

            const receiveAddress = receiveAmount && receiveAmount.address ? receiveAmount.address : "";

            if (!spendAmount.address) {
                return {
                    status: PaymentSummaryStatus.NoSpentAmountAddress,
                };
            }
            // Successful payment transaction always has a receiving address
            if (this.successStatus === TransactionSuccessStatus.SUCCESS && !receiveAddress) {
                return {
                    status: PaymentSummaryStatus.NoReceiveAmountAddress,
                };
            }
            if (this.intendedSpentAmounts.length !== 1 || this.intendedReceivedAmounts.length !== 1) {
                return {
                    status: PaymentSummaryStatus.UnexpectedNumberOfParticipants,
                };
            }
            const intendedSpendAmounts = this.intendedSpentAmounts[0];
            const intendedReceivedAmounts = this.intendedReceivedAmounts[0];
            if (!intendedSpendAmounts.address) {
                return {
                    status: PaymentSummaryStatus.NoIntendedSpentAmountAddress,
                };
            }
            if (!intendedReceivedAmounts.address) {
                return {
                    status: PaymentSummaryStatus.NoIntendedReceiveAmountAddress,
                };
            }

            return {
                status: PaymentSummaryStatus.Success,
                response: {
                    blockTimestamp: this.unixTimestamp,
                    transactionHash: this.stdTxid,
                    sourceAddress: spendAmount.address,
                    sourceAddressHash: standardAddressHash(spendAmount.address),
                    sourceAddressesRoot: this.sourceAddressesRoot,
                    receivingAddressHash: receiveAddress ? standardAddressHash(receiveAddress) : ZERO_BYTES_32,
                    receivingAddress: receiveAddress,
                    spentAmount: spendAmount.amount,
                    // TODO: Check if intended sent value can be set
                    receivedAmount:
                        this.successStatus === TransactionSuccessStatus.SUCCESS ? receiveAmount.amount : BigInt(0),
                    transactionStatus: this.successStatus,
                    // For transactions that are not successful but still in block
                    intendedSourceAmount: BigInt(intendedSpendAmounts.amount),

                    intendedReceivingAddressHash: standardAddressHash(intendedReceivedAmounts.address),
                    intendedReceivingAddress: intendedReceivedAmounts.address,
                    intendedReceivingAmount: BigInt(intendedReceivedAmounts.amount),

                    oneToOne: true,
                    paymentReference: this.stdPaymentReference,
                    toOne: true,
                },
            };
        }
        return {
            status: PaymentSummaryStatus.NotNativePayment,
        };
    }

    public xrpPaymentSummary(): XrpPaymentSummaryResponse {
        const paymentSummary = this.paymentSummary({ inUtxo: 0n, outUtxo: 0n });
        if (paymentSummary.status !== PaymentSummaryStatus.Success) {
            return {
                status: paymentSummary.status,
            };
        }
        return {
            status: PaymentSummaryStatus.Success,
            response: {
                ...paymentSummary.response,
                hasDestinationTag: this.destinationTag !== undefined,
                destinationTag: this.destinationTag ?? 0,
                hasMemoData: this.firstReference !== undefined,
                memoData: this.firstReference ?? "",
            },
        };
    }

    public balanceDecreasingSummary(sourceAddressIndicator: string): BalanceDecreasingSummaryResponse {
        if (!isValidBytes32Hex(sourceAddressIndicator)) {
            return { status: BalanceDecreasingSummaryStatus.NotValidSourceAddressFormat };
        }
        const spentAmounts = this.spentAmounts;
        for (const spendAmount of spentAmounts) {
            if (
                spendAmount.address &&
                unPrefix0x(standardAddressHash(spendAmount.address)).toLowerCase() ===
                    unPrefix0x(sourceAddressIndicator).toLowerCase()
            ) {
                // We found the address we are looking for
                return {
                    status: BalanceDecreasingSummaryStatus.Success,
                    response: {
                        blockTimestamp: this.unixTimestamp,
                        transactionHash: this.stdTxid,
                        sourceAddressIndicator: sourceAddressIndicator,
                        sourceAddressHash: standardAddressHash(spendAmount.address),
                        sourceAddress: spendAmount.address,
                        spentAmount: spendAmount.amount,
                        paymentReference: this.isNativePayment ? this.stdPaymentReference : ZERO_BYTES_32,
                        transactionStatus: this.successStatus,
                        isFull: true,
                    },
                };
            }
        }
        const feeSigner = this.feeSignerTotalAmount;
        if (feeSigner.address && standardAddressHash(feeSigner.address) === sourceAddressIndicator) {
            // We found the address we are looking for
            return {
                status: BalanceDecreasingSummaryStatus.Success,
                response: {
                    blockTimestamp: this.unixTimestamp,
                    transactionHash: this.stdTxid,
                    sourceAddressIndicator: sourceAddressIndicator,
                    sourceAddressHash: standardAddressHash(feeSigner.address),
                    sourceAddress: feeSigner.address,
                    spentAmount: feeSigner.amount,
                    paymentReference: this.isNativePayment ? this.stdPaymentReference : ZERO_BYTES_32,
                    transactionStatus: this.successStatus,
                    isFull: true,
                },
            };
        }
        // We didn't find the address we are looking for
        return { status: BalanceDecreasingSummaryStatus.NoSourceAddress };
    }

    public paymentNonexistenceSummary(): PaymentNonexistenceSummaryResponse {
        if (this.isNativePayment) {
            // Is native transfer
            // Successful transaction of type payment always only one source and one receiving address
            if (this.successStatus === TransactionSuccessStatus.SUCCESS && this.receivedAmounts.length !== 1) {
                return {
                    status: PaymentNonexistenceSummaryStatus.UnexpectedNumberOfParticipants,
                };
            }
            const receiveAmount = this.receivedAmounts[0];

            const receiveAddress = receiveAmount && receiveAmount.address ? receiveAmount.address : "";

            // Successful payment transaction always has a receiving address
            if (this.successStatus === TransactionSuccessStatus.SUCCESS && !receiveAddress) {
                return {
                    status: PaymentNonexistenceSummaryStatus.NoReceiveAmountAddress,
                };
            }
            if (this.intendedReceivedAmounts.length !== 1) {
                return {
                    status: PaymentNonexistenceSummaryStatus.UnexpectedNumberOfParticipants,
                };
            }
            const intendedReceivedAmounts = this.intendedReceivedAmounts[0];

            if (!intendedReceivedAmounts.address) {
                return {
                    status: PaymentNonexistenceSummaryStatus.NoIntendedReceiveAmountAddress,
                };
            }

            return {
                status: PaymentNonexistenceSummaryStatus.Success,
                response: {
                    blockTimestamp: this.unixTimestamp,
                    transactionHash: this.stdTxid,
                    sourceAddressesRoot: this.sourceAddressesRoot,
                    receivingAddressHash: receiveAddress ? standardAddressHash(receiveAddress) : ZERO_BYTES_32,
                    receivingAddress: receiveAddress,
                    receivedAmount:
                        this.successStatus === TransactionSuccessStatus.SUCCESS ? receiveAmount.amount : BigInt(0),
                    transactionStatus: this.successStatus,
                    // For transactions that are not successful but still in block
                    intendedReceivingAddress: intendedReceivedAmounts.address,
                    intendedReceivingAddressHash: intendedReceivedAmounts.address
                        ? standardAddressHash(intendedReceivedAmounts.address)
                        : ZERO_BYTES_32,

                    intendedReceivingAmount: BigInt(intendedReceivedAmounts.amount),

                    paymentReference: this.stdPaymentReference,
                    toOne: true,
                },
            };
        }
        return {
            status: PaymentNonexistenceSummaryStatus.NotNativePayment,
        };
    }

    //////////////////////////////
    //// Xrp specific methods ////
    //////////////////////////////

    public get isAccountCreate(): boolean {
        if (this.type === "Payment") {
            if (this.data.result.meta) {
                if (typeof this.data.result.meta === "string") {
                    return false;
                }
                const Meta = this.data.result.meta;
                for (const elem of Meta.AffectedNodes) {
                    if ("CreatedNode" in elem) {
                        if ("Account" in elem.CreatedNode.NewFields) {
                            if (elem.CreatedNode.NewFields.Account === this.receivingAddresses[0]) {
                                return true;
                            }
                        }
                    }
                }
                return false;
            }
            return false;
        }
        return false;
    }
}
