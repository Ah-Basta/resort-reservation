import { PageHeading, ThemeControl } from "./shared/UI";

export default function Terms() {
  return (
    <main className="portal-frame">
      <div className="portal-account-actions">
        <ThemeControl />
      </div>
      <a
        className="portal-back button secondary"
        href="#/guest"
        aria-label="Back to accommodations"
        title="Back to accommodations"
      >
        ←
      </a>
      <PageHeading
        title="Terms & Services"
        subtitle="Please review these booking terms before confirming a reservation."
      />
      <section className="panel auth-panel stack">
        <div>
          <h2>Reservation details</h2>
          <p>
            Check the accommodation, dates, arrival and departure times, and
            guest count before confirming. The reservation is subject to
            availability and the capacity shown on the listing.
          </p>
        </div>
        <div>
          <h2>Prices and payment</h2>
          <p>
            The price shown when you book is the amount recorded for your
            reservation. Online payment is not collected through this website.
            Contact the resort to confirm payment arrangements before arrival.
          </p>
        </div>
        <div>
          <h2>Changes and cancellations</h2>
          <p>
            Contact the resort directly to request a change or cancellation.
            Any applicable cancellation or refund conditions should be confirmed
            with the resort before completing your reservation.
          </p>
        </div>
        <div>
          <h2>Accurate information</h2>
          <p>
            Provide accurate contact and guest information and notify the resort
            if your plans change. Do not make a reservation for more guests than
            the accommodation allows.
          </p>
        </div>
      </section>
    </main>
  );
}
