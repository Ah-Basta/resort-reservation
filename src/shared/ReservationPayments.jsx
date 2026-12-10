import { useEffect, useState } from "react";
import { apiGet, apiPost } from "../auth/api";
import { Field, Notice } from "./UI";

const formatCurrency = (amount) =>
  new Intl.NumberFormat("en-PH", {
    style: "currency",
    currency: "PHP",
    maximumFractionDigits: 2,
  }).format(Number(amount) || 0);

export default function ReservationPayments({ reservation, onUpdated }) {
  const [payments, setPayments] = useState([]);
  const [amount, setAmount] = useState("");
  const [paymentType, setPaymentType] = useState("full_payment");
  const [method, setMethod] = useState("GCash");
  const [providerReference, setProviderReference] = useState("");
  const [refundReferences, setRefundReferences] = useState({});
  const [refundMethods, setRefundMethods] = useState({});
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  async function refreshPayments() {
    const response = await apiGet(`reservations/${encodeURIComponent(reservation.id)}/payments`);
    setPayments(response.payments);
  }

  useEffect(() => {
    let active = true;
    apiGet(`reservations/${encodeURIComponent(reservation.id)}/payments`)
      .then((response) => {
        if (active) setPayments(response.payments);
      })
      .catch((problem) => {
        if (active) setError(problem.message);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => { active = false; };
  }, [reservation.id]);

  const receipts = payments
    .filter((payment) => payment.payment_type !== "refund" && payment.status === "verified")
    .reduce((sum, payment) => sum + Number(payment.amount), 0);
  const paymentRefunds = payments
    .filter((payment) => payment.payment_type === "refund" && payment.status === "refunded")
    .reduce((sum, payment) => sum + Number(payment.amount), 0);
  const reservationTotal = Number(reservation.total_price ?? reservation.totalPrice) || 0;
  const reservationStatus = String(reservation.status).toLowerCase();
  const isCancelled = reservationStatus === "cancelled";
  const discountPercent = Number(reservation.discount_percent ?? reservation.discountPercent) || 0;
  const recordedRefundPercent = Number(reservation.refund_percent ?? reservation.refundPercent) || 0;
  const refundPercent = recordedRefundPercent > 0
    ? recordedRefundPercent
    : isCancelled
      ? (reservation.refund_reason ?? reservation.refundReason) === "guest_request" ? 85 : 100
      : 0;
  const inferredRefund = isCancelled
    ? receipts * refundPercent / 100
    : reservationStatus === "confirmed" && discountPercent > 0
      ? Math.max(0, receipts - reservationTotal)
      : 0;
  const storedRefund = Math.min(
    Number(reservation.refund_amount ?? reservation.refundAmount) || inferredRefund,
    receipts
  );
  const refundsSent = Math.min(receipts, Math.max(paymentRefunds, storedRefund));
  const outstanding = isCancelled
    ? 0
    : Math.max(0, reservationTotal - receipts + (receipts > 0 ? refundsSent : 0));

  async function recordPayment(event) {
    event.preventDefault();
    setSaving(true);
    setError("");
    setNotice("");
    try {
      const response = await apiPost(
        `reservations/${encodeURIComponent(reservation.id)}/payments`,
        {
          amount,
          payment_type: paymentType,
          method,
          provider_reference: providerReference,
        }
      );
      setNotice(response.message);
      setAmount("");
      setProviderReference("");
      await refreshPayments();
      window.dispatchEvent(new Event("payments-updated"));
      onUpdated?.(response.reservation_status);
    } catch (problem) {
      setError(problem.message);
    } finally {
      setSaving(false);
    }
  }

  async function markRefundSent(paymentId) {
    setSaving(true);
    setError("");
    setNotice("");
    try {
      const response = await apiPost(`payments/${paymentId}/mark-refunded`, {
        provider_reference: refundReferences[paymentId] || "",
        method: refundMethods[paymentId] || payment.method || "GCash",
      });
      setNotice(response.message);
      await refreshPayments();
      window.dispatchEvent(new Event("payments-updated"));
      window.dispatchEvent(new Event("reservation-status-updated"));
      onUpdated?.();
    } catch (problem) {
      setError(problem.message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="reservation-payment-ledger">
      <h3>Payments and refunds</h3>
      <div className="reservation-payment-summary">
        <span>Received: <strong>{formatCurrency(receipts)}</strong></span>
        <span>Refunded: <strong>{formatCurrency(refundsSent)}</strong></span>
        <span>Balance: <strong>{formatCurrency(outstanding)}</strong></span>
      </div>
      <p className="hint">
          This prototype records amounts for display and reporting; it does not connect to a payment method or transfer money.
      </p>
      {error && <Notice error>{error}</Notice>}
      {notice && <Notice>{notice}</Notice>}
      {loading ? (
        <p>Loading payment records…</p>
      ) : payments.length > 0 ? (
        <div className="table-scroll">
          <table>
            <thead>
              <tr>
                <th scope="col">Type</th>
                <th scope="col">Amount</th>
                <th scope="col">Method</th>
                <th scope="col">Status</th>
                <th scope="col">Reference</th>
                <th scope="col">Action</th>
              </tr>
            </thead>
            <tbody>
              {payments.map((payment) => (
                <tr key={payment.id}>
                  <td>{payment.payment_type.replaceAll("_", " ")}</td>
                  <td>{formatCurrency(payment.amount)}</td>
                  <td>{payment.method || "—"}</td>
                  <td>{payment.status.replaceAll("_", " ")}</td>
                  <td>{payment.provider_reference || "—"}</td>
                  <td>
                    {payment.payment_type === "refund" && payment.status === "pending" && (
                      <div className="refund-record-actions">
                        <select
                          aria-label={`Refund method for payment ${payment.id}`}
                          value={refundMethods[payment.id] || payment.method || "GCash"}
                          onChange={(event) => setRefundMethods((current) => ({
                            ...current,
                            [payment.id]: event.target.value,
                          }))}
                        >
                          <option>GCash</option>
                          <option>Maya</option>
                          <option>Bank transfer</option>
                        </select>
                        <input
                          aria-label={`Transfer reference for refund ${payment.id}`}
                          placeholder="Transfer reference"
                          value={refundReferences[payment.id] || ""}
                          onChange={(event) => setRefundReferences((current) => ({
                            ...current,
                            [payment.id]: event.target.value,
                          }))}
                        />
                        <button
                          className="button secondary small"
                          type="button"
                          disabled={saving || !refundReferences[payment.id]?.trim()}
                          onClick={() => markRefundSent(payment.id)}
                        >
                          Mark sent
                        </button>
                      </div>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p>
          {storedRefund > 0
            ? `Refund adjustment: ${formatCurrency(storedRefund)} based on the booking total.`
            : "No payment entries have been recorded."}
        </p>
      )}
      {String(reservation.status).toLowerCase() !== "cancelled" && outstanding > 0 && (
        <form className="reservation-payment-form" onSubmit={recordPayment}>
          <Field label="Amount received">
            {(id) => (
              <input
                id={id}
                type="number"
                min="0.01"
                max={outstanding.toFixed(2)}
                step="0.01"
                required
                value={amount}
                onChange={(event) => setAmount(event.target.value)}
              />
            )}
          </Field>
          <Field label="Payment type">
            {(id) => (
              <select id={id} value={paymentType} onChange={(event) => setPaymentType(event.target.value)}>
                <option value="full_payment">Full payment</option>
                <option value="deposit">Deposit</option>
                <option value="balance">Balance</option>
              </select>
            )}
          </Field>
          <Field label="Method">
            {(id) => (
              <select id={id} value={method} onChange={(event) => setMethod(event.target.value)}>
                <option>GCash</option>
                <option>Maya</option>
                <option>Bank transfer</option>
                <option>Cash</option>
                <option>Other</option>
              </select>
            )}
          </Field>
          <Field label="Transaction reference (optional)">
            {(id) => (
              <input
                id={id}
                maxLength="150"
                value={providerReference}
                onChange={(event) => setProviderReference(event.target.value)}
              />
            )}
          </Field>
          <button className="button" type="submit" disabled={saving || !amount}>
            {saving ? "Recording…" : "Record received payment"}
          </button>
        </form>
      )}
    </section>
  );
}