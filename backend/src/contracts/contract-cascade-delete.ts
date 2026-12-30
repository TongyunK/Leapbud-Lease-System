import { Prisma } from '@prisma/client';
import { syncReceivableReceivedAmounts } from '../receipts/receivable-received.sync';

type Tx = Prisma.TransactionClient;

function uniq(ids: Array<string | null | undefined>): string[] {
  return [...new Set(ids.map((id) => String(id || '').trim()).filter(Boolean))];
}

async function expandInvoiceIds(tx: Tx, contractId: string): Promise<string[]> {
  const seed = await tx.invoice.findMany({
    where: { contractId },
    select: { id: true },
  });
  const ids = new Set(seed.map((row) => row.id));
  let grew = true;
  while (grew) {
    grew = false;
    if (!ids.size) break;
    const extra = await tx.invoice.findMany({
      where: { lateFeeSourceInvoiceId: { in: [...ids] } },
      select: { id: true },
    });
    for (const row of extra) {
      if (!ids.has(row.id)) {
        ids.add(row.id);
        grew = true;
      }
    }
  }
  return [...ids];
}

/**
 * 删除一份合约及其关联财务／业务数据（发票、应收、收据、结算、退款、流水等）。
 * 须在事务内调用；合约本体由调用方最后删除。
 */
export async function purgeContractRelatedData(
  tx: Tx,
  contractId: string,
): Promise<{ keepReceivableIds: string[] }> {
  const contract = await tx.contract.findUnique({
    where: { id: contractId },
    select: { id: true, bookingDepositReceiptId: true },
  });
  if (!contract) return { keepReceivableIds: [] };

  await tx.contract.updateMany({
    where: { renewedFromId: contractId },
    data: { renewedFromId: null },
  });
  await tx.contractDepositTransfer.deleteMany({
    where: {
      OR: [{ fromContractId: contractId }, { toContractId: contractId }],
    },
  });

  const invoiceIds = await expandInvoiceIds(tx, contractId);
  const receivables = await tx.receivable.findMany({
    where: {
      OR: [
        { contractId },
        ...(invoiceIds.length ? [{ invoiceId: { in: invoiceIds } }] : []),
      ],
    },
    select: { id: true },
  });
  const receivableIds = receivables.map((row) => row.id);

  const settlements = await tx.contractSettlement.findMany({
    where: { contractId },
    select: { id: true, depositRefundId: true },
  });
  const settlementIds = settlements.map((row) => row.id);

  const depositRefunds = await tx.depositRefund.findMany({
    where: { contractId },
    select: { id: true },
  });
  const depositRefundIds = uniq([
    ...depositRefunds.map((row) => row.id),
    ...settlements.map((row) => row.depositRefundId),
  ]);

  const refundOrders = await tx.refundOrder.findMany({
    where: {
      OR: [
        { contractId },
        ...(settlementIds.length ? [{ settlementId: { in: settlementIds } }] : []),
        ...(depositRefundIds.length
          ? [{ depositRefundId: { in: depositRefundIds } }]
          : []),
      ],
    },
    select: { id: true },
  });
  const refundOrderIds = refundOrders.map((row) => row.id);

  const receiptWhere: Prisma.ReceiptWhereInput[] = [{ contractId }];
  if (invoiceIds.length) receiptWhere.push({ invoiceId: { in: invoiceIds } });
  if (receivableIds.length) {
    receiptWhere.push({ receivableId: { in: receivableIds } });
    receiptWhere.push({
      allocations: { some: { receivableId: { in: receivableIds } } },
    });
  }
  if (contract.bookingDepositReceiptId) {
    receiptWhere.push({ id: contract.bookingDepositReceiptId });
  }
  const receipts = await tx.receipt.findMany({
    where: { OR: receiptWhere },
    select: {
      id: true,
      contractId: true,
      invoiceId: true,
      receivableId: true,
      allocations: { select: { receivableId: true } },
    },
  });
  const receiptIds = receipts.map((row) => row.id);

  if (refundOrderIds.length) {
    await tx.cashFlow.deleteMany({
      where: { refundOrderId: { in: refundOrderIds } },
    });
    await tx.refundOrder.deleteMany({ where: { id: { in: refundOrderIds } } });
  }
  if (settlementIds.length) {
    await tx.contractSettlement.deleteMany({ where: { id: { in: settlementIds } } });
  }
  if (depositRefundIds.length) {
    await tx.depositRefund.deleteMany({ where: { id: { in: depositRefundIds } } });
  }

  if (receivableIds.length) {
    await tx.receiptAllocation.deleteMany({
      where: { receivableId: { in: receivableIds } },
    });
  }
  if (invoiceIds.length) {
    await tx.receiptAllocation.deleteMany({
      where: { invoiceId: { in: invoiceIds } },
    });
  }

  const keepReceivableIds: string[] = [];
  const deleteReceiptIds: string[] = [];
  for (const receipt of receipts) {
    const remaining = await tx.receiptAllocation.findMany({
      where: { receiptId: receipt.id },
      select: { receivableId: true },
    });
    keepReceivableIds.push(...remaining.map((row) => row.receivableId));
    const ownsReceipt =
      receipt.contractId === contractId ||
      (receipt.invoiceId != null && invoiceIds.includes(receipt.invoiceId)) ||
      (receipt.receivableId != null && receivableIds.includes(receipt.receivableId)) ||
      receipt.id === contract.bookingDepositReceiptId;
    if (!remaining.length && ownsReceipt) {
      deleteReceiptIds.push(receipt.id);
      continue;
    }
    if (!remaining.length && !ownsReceipt) {
      deleteReceiptIds.push(receipt.id);
      continue;
    }
    const patch: Prisma.ReceiptUncheckedUpdateInput = {};
    if (receipt.contractId === contractId) patch.contractId = null;
    if (receipt.invoiceId && invoiceIds.includes(receipt.invoiceId)) {
      patch.invoiceId = null;
    }
    if (receipt.receivableId && receivableIds.includes(receipt.receivableId)) {
      patch.receivableId = null;
    }
    if (Object.keys(patch).length) {
      await tx.receipt.update({ where: { id: receipt.id }, data: patch });
    }
  }

  const cashFlowOr: Prisma.CashFlowWhereInput[] = [];
  if (deleteReceiptIds.length) {
    cashFlowOr.push({ receiptId: { in: deleteReceiptIds } });
  }
  cashFlowOr.push({
    contractId,
    OR: [{ receiptId: null }, ...(deleteReceiptIds.length ? [{ receiptId: { in: deleteReceiptIds } }] : [])],
  });
  await tx.cashFlow.deleteMany({ where: { OR: cashFlowOr } });

  const writeoffOr: Prisma.ReceivableWriteoffWhereInput[] = [];
  if (receivableIds.length) writeoffOr.push({ receivableId: { in: receivableIds } });
  if (settlementIds.length) writeoffOr.push({ settlementId: { in: settlementIds } });
  if (deleteReceiptIds.length) writeoffOr.push({ receiptId: { in: deleteReceiptIds } });
  if (writeoffOr.length) {
    await tx.receivableWriteoff.deleteMany({ where: { OR: writeoffOr } });
  }

  if (deleteReceiptIds.length) {
    await tx.bookingDepositMovement.deleteMany({
      where: { bookingDepositReceiptId: { in: deleteReceiptIds } },
    });
    await tx.whatsappSendLog.deleteMany({
      where: { receiptId: { in: deleteReceiptIds } },
    });
    await tx.contract.updateMany({
      where: { bookingDepositReceiptId: { in: deleteReceiptIds } },
      data: { bookingDepositReceiptId: null },
    });
    await tx.receipt.deleteMany({ where: { id: { in: deleteReceiptIds } } });
  }

  if (receivableIds.length) {
    await tx.receivable.deleteMany({ where: { id: { in: receivableIds } } });
  }
  if (invoiceIds.length) {
    await tx.invoice.updateMany({
      where: { lateFeeSourceInvoiceId: { in: invoiceIds } },
      data: { lateFeeSourceInvoiceId: null },
    });
    await tx.whatsappSendLog.deleteMany({
      where: { invoiceId: { in: invoiceIds } },
    });
    await tx.invoice.deleteMany({ where: { id: { in: invoiceIds } } });
  }

  await tx.whatsappSendLog.deleteMany({ where: { contractId } });
  await tx.bookingDepositMovement.deleteMany({ where: { contractId } });
  await tx.contract.update({
    where: { id: contractId },
    data: { bookingDepositReceiptId: null },
  });

  const leftoverKeep = uniq(keepReceivableIds).filter(
    (id) => !receivableIds.includes(id),
  );
  if (leftoverKeep.length) {
    await syncReceivableReceivedAmounts(tx, leftoverKeep);
  }

  return { keepReceivableIds: leftoverKeep };
}
