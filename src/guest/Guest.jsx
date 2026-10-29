import { useEffect, useState } from "react";
import { getSession } from "../auth/api";
import {
  addDays,
  formatDate,
  localToday,
  nights,
  rooms,
  useResort,
} from "../shared/Store";

import {
  Badge,
  Field,
  Layout,
  Notice,
  PageHeading,
} from "../shared/UI";

const defaultSearch = {
  arrival: addDays(localToday(), 7),
  departure: addDays(localToday(), 9),
  guests: "2",
  category: "all",
  availability: "all",
};

const formatMoney = (amount) =>
  new Intl.NumberFormat("en-PH", {
    style: "currency",
    currency: "PHP",
    maximumFractionDigits: 0,
  }).format(amount);

export default function Guest({ mobile = false }) {
  const { bookings, isAvailable, saveBooking } = useResort();
  const [search, setSearch] = useState(defaultSearch);
  const [appliedSearch, setAppliedSearch] =
    useState(defaultSearch);
  const [error, setError] = useState("");
  const [guest, setGuest] = useState(null);
  const [selectedRoom, setSelectedRoom] = useState(null);
  const [bookingDates, setBookingDates] = useState(defaultSearch);
  const [bookingPhone, setBookingPhone] = useState("");
  const [paymentChoice, setPaymentChoice] = useState("deposit");
  const [bookingComplete, setBookingComplete] = useState(null);

  useEffect(() => {
    let active = true;
    const pendingRoomId = window.sessionStorage.getItem(
      "resort-pending-room"
    );
    const pendingArrival = window.sessionStorage.getItem(
      "resort-pending-arrival"
    );
    const pendingDeparture = window.sessionStorage.getItem(
      "resort-pending-departure"
    );
    const pendingGuests = window.sessionStorage.getItem(
      "resort-pending-guests"
    );

    getSession()
      .then(({ user }) => {
        if (!active) return;
        if (user?.role === "guest") {
          setGuest(user);
          const room = rooms.find((item) => item.id === pendingRoomId);
          if (room) {
            setSelectedRoom(room);
            const pendingSearch = {
              ...defaultSearch,
              arrival: pendingArrival || defaultSearch.arrival,
              departure: pendingDeparture || defaultSearch.departure,
              guests: pendingGuests || defaultSearch.guests,
            };
            setSearch(pendingSearch);
            setAppliedSearch(pendingSearch);
            setBookingDates({
              ...pendingSearch,
              departure: room.type === "Spot"
                ? pendingSearch.arrival
                : pendingSearch.departure,
            });
            window.sessionStorage.removeItem("resort-pending-room");
            window.sessionStorage.removeItem("resort-pending-arrival");
            window.sessionStorage.removeItem("resort-pending-departure");
            window.sessionStorage.removeItem("resort-pending-guests");
          }
        }
      })
      .catch((problem) => {
        if (active) setError(problem.message);
      });

    return () => {
      active = false;
    };
  }, []);

  const results = rooms
    .filter(
      (room) =>
        appliedSearch.category === "all" ||
        room.category === appliedSearch.category
    )
    .filter((room) => room.capacity >= Number(appliedSearch.guests))
    .map((room) => {
      const available = isAvailable(
        room.id,
        appliedSearch.arrival,
        appliedSearch.departure,
        Number(appliedSearch.guests)
      );

      if (available) return { room, available, nextOpening: null };

      const stayLength =
        room.type === "Spot"
          ? 0
          : nights(
              appliedSearch.arrival,
              appliedSearch.departure
            );

      let nextOpening = null;

      for (let offset = 1; offset <= 90; offset += 1) {
        const arrival = addDays(appliedSearch.arrival, offset);
        const departure =
          room.type === "Spot"
            ? arrival
            : addDays(arrival, stayLength);

        if (
          isAvailable(
            room.id,
            arrival,
            departure,
            Number(appliedSearch.guests)
          )
        ) {
          nextOpening = arrival;
          break;
        }
      }

      return { room, available, nextOpening };
    })
    .filter(({ available, nextOpening }) => {
      if (appliedSearch.availability === "available") {
        return available;
      }

      if (appliedSearch.availability === "upcoming") {
        return !available && Boolean(nextOpening);
      }

      return available || Boolean(nextOpening);
    });

  function updateSearch(event) {
    setSearch((current) => ({
      ...current,
      [event.target.name]: event.target.value,
    }));
  }

  function checkAvailability(event) {
    event.preventDefault();
    setError("");

    if (
      search.category !== "Lounge room" &&
      search.departure <= search.arrival
    ) {
      setError("Check-out must be later than check-in.");
      return;
    }

    setAppliedSearch({ ...search });
  }

  function viewNextOpening(room, arrival) {
    const stayLength =
      room.type === "Spot"
        ? 0
        : nights(
            appliedSearch.arrival,
            appliedSearch.departure
          );
    const nextSearch = {
      ...appliedSearch,
      arrival,
      departure:
        room.type === "Spot"
          ? arrival
          : addDays(arrival, stayLength),
      availability: "all",
    };

    setSearch(nextSearch);
    setAppliedSearch(nextSearch);
  }

  function beginBooking(room) {
    setError("");
    setBookingComplete(null);
    if (!guest) {
      window.sessionStorage.setItem("resort-pending-room", room.id);
      window.sessionStorage.setItem(
        "resort-pending-arrival",
        appliedSearch.arrival
      );
      window.sessionStorage.setItem(
        "resort-pending-departure",
        appliedSearch.departure
      );
      window.sessionStorage.setItem(
        "resort-pending-guests",
        appliedSearch.guests
      );
      window.location.hash = "#/guest-login";
      return;
    }

    setSelectedRoom(room);
    setBookingDates({
      ...appliedSearch,
      departure: room.type === "Spot"
        ? appliedSearch.arrival
        : appliedSearch.departure,
    });
  }

  function submitBooking(event) {
    event.preventDefault();
    setError("");

    const stayNights =
      selectedRoom.type === "Spot"
        ? 1
        : nights(bookingDates.arrival, bookingDates.departure);
    const totalPrice = selectedRoom.rate * stayNights;
    const [firstName, ...lastNameParts] = guest.full_name.split(" ");

    try {
      const reservation = saveBooking({
        guestId: guest.id,
        roomId: selectedRoom.id,
        firstName,
        lastName: lastNameParts.join(" "),
        email: guest.email,
        phone: bookingPhone,
        arrival: bookingDates.arrival,
        departure: selectedRoom.type === "Spot"
          ? bookingDates.arrival
          : bookingDates.departure,
        guests: bookingDates.guests,
        paymentChoice,
        totalPrice,
        paymentAmount:
          paymentChoice === "full" ? totalPrice : totalPrice * 0.5,
      });
      setBookingComplete(reservation);
      setSelectedRoom(null);
    } catch (problem) {
      setError(problem.message);
    }
  }

  const workspaceName = guest ? `Signed in: ${guest.full_name}` : "Browsing as guest";
  const guestBookings = bookings.filter(
    (booking) => String(booking.guestId) === String(guest?.id)
  );

  return (
    <Layout mobile={mobile} workspaceName={workspaceName}>
      {error && <Notice error>{error}</Notice>}
      <PageHeading
        title="Find your stay"
        subtitle="Browse accommodation, compare capacity, and check availability before you book."
      />
      <div className="guest-access-links">
        {guest ? (
          <>
            <span>Signed in as {guest.full_name}</span>
            <a href="#/guest-login">Account</a>
          </>
        ) : (
          <>
            <a className="button secondary small" href="#/guest-login">
              Sign in
            </a>
            <a className="button small" href="#/guest-register">
              Sign up
            </a>
          </>
        )}
         </div>

      <div className="guest-access-links">
        <a className="button secondary small" href="#/manager">
          Manager Login
        </a>
      </div>

      <form
        className="panel search-grid"
        onSubmit={checkAvailability}
      >
        <Field label="Check-in / arrival">
          {(id) => (
            <input
              id={id}
              type="date"
              name="arrival"
              min={localToday()}
              value={search.arrival}
              onChange={updateSearch}
              required
            />
          )}
        </Field>

        <Field label="Check-out / departure">
          {(id) => (
            <input
              id={id}
              type="date"
              name="departure"
              min={addDays(search.arrival, 1)}
              value={search.departure}
              onChange={updateSearch}
              disabled={search.category === "Lounge room"}
              required={search.category !== "Lounge room"}
            />
          )}
        </Field>

        <Field label="Guests">
          {(id) => (
            <select
              id={id}
              name="guests"
              value={search.guests}
              onChange={updateSearch}
            >
              {[1, 2, 3, 4, 5, 6].map((number) => (
                <option key={number} value={number}>
                  {number} adult{number > 1 ? "s" : ""}
                </option>
              ))}
            </select>
          )}
        </Field>

        <Field label="Accommodation">
          {(id) => (
            <select
              id={id}
              name="category"
              value={search.category}
              onChange={updateSearch}
            >
              <option value="all">All types</option>
              <option value="Bedroom">Bedroom</option>
              <option value="Lounge room">Lounge room</option>
              <option value="Cottage">Cottage</option>
            </select>
          )}
        </Field>

        <Field label="Availability">
          {(id) => (
            <select
              id={id}
              name="availability"
              value={search.availability}
              onChange={updateSearch}
            >
              <option value="all">Available or upcoming</option>
              <option value="available">
                Available on these dates
              </option>
              <option value="upcoming">
                Show upcoming openings
              </option>
            </select>
          )}
        </Field>

        <button className="button" type="submit">
          Find stays
        </button>
      </form>

      <div className="results-heading">
        <h2>
          {results.length} stay{results.length === 1 ? "" : "s"} to
          explore
        </h2>
        <p>
          {formatDate(appliedSearch.arrival)}
          {appliedSearch.category !== "Lounge room" && (
            <> – {formatDate(appliedSearch.departure)}</>
          )}
          {" · "}
          {appliedSearch.guests} adults
        </p>
      </div>

      <section className="room-grid" aria-label="Accommodation options">
        {results.map(({ room, available, nextOpening }) => (
          <article className="stay-card" key={room.id}>
            <div className="stay-image-wrap">
              <img
                className="stay-image"
                src={room.image}
                alt={`${room.name} accommodation`}
                loading="lazy"
              />
              <span className="stay-category">{room.category}</span>
            </div>

            <div className="stay-copy">
              <div className="stay-title">
                <h3>{room.name}</h3>
                <Badge>
                  {available
                    ? "Available"
                    : `Opens ${formatDate(nextOpening)}`}
                </Badge>
              </div>
              <p>{room.description}</p>
              <div className="stay-meta">
                <span>Up to {room.capacity} guests</span>
                <span>
                  {formatMoney(room.rate)}{" "}
                  {room.type === "Spot" ? "/ day" : "/ night"}
                </span>
              </div>
              {available ? (
                <button
                  className="button"
                  type="button"
                  onClick={() => beginBooking(room)}
                >
                  Book now
                </button>
              ) : (
                <button
                  className="button"
                  type="button"
                  onClick={() => viewNextOpening(room, nextOpening)}
                >
                  View next opening
                </button>
              )}
            </div>
          </article>
        ))}

        {results.length === 0 && (
          <p className="empty">
            No stays match those filters. Try other dates, a different
            type, or fewer guests.
          </p>
        )}
      </section>

      {error && <Notice error>{error}</Notice>}

      {bookingComplete && (
        <section className="panel section-gap" role="status">
          <h2>Demo reservation created</h2>
          <p>
            Reference {bookingComplete.id} for{" "}
            {rooms.find((room) => room.id === bookingComplete.roomId)?.name ?? "your stay"}.
            This booking is stored only in this browser and no payment was processed.
          </p>
        </section>
      )}

      {selectedRoom && guest && (
        <section className="panel section-gap">
          <div className="section-title">
            <div>
              <h2>Reserve {selectedRoom.name}</h2>
              <p>
                Local demo reservation · payment is not processed
              </p>
            </div>
            <button
              className="button secondary small"
              type="button"
              onClick={() => setSelectedRoom(null)}
            >
              Close
            </button>
          </div>
          <form className="stack" onSubmit={submitBooking}>
            <Field label="Check-in / arrival">
              {(id) => (
                <input
                  id={id}
                  type="date"
                  min={localToday()}
                  value={bookingDates.arrival}
                  required
                  onChange={(event) =>
                    setBookingDates((current) => ({
                      ...current,
                      arrival: event.target.value,
                    }))
                  }
                />
              )}
            </Field>
            {selectedRoom.type !== "Spot" && (
              <Field label="Check-out / departure">
                {(id) => (
                  <input
                    id={id}
                    type="date"
                    min={addDays(bookingDates.arrival, 1)}
                    value={bookingDates.departure}
                    required
                    onChange={(event) =>
                      setBookingDates((current) => ({
                        ...current,
                        departure: event.target.value,
                      }))
                    }
                  />
                )}
              </Field>
            )}
            <Field label="Guests">
              {(id) => (
                <select
                  id={id}
                  value={bookingDates.guests}
                  onChange={(event) =>
                    setBookingDates((current) => ({
                      ...current,
                      guests: event.target.value,
                    }))
                  }
                >
                  {Array.from(
                    { length: selectedRoom.capacity },
                    (_, index) => index + 1
                  ).map((count) => (
                    <option key={count} value={count}>
                      {count} guest{count === 1 ? "" : "s"}
                    </option>
                  ))}
                </select>
              )}
            </Field>
            <Field label="Contact phone">
              {(id) => (
                <input
                  id={id}
                  type="tel"
                  value={bookingPhone}
                  maxLength="30"
                  required
                  onChange={(event) => setBookingPhone(event.target.value)}
                />
              )}
            </Field>
            <p>
              Guest: {guest.full_name} ({guest.email})
            </p>
            <Field label="Payment preference (demo only)">
              {(id) => (
                <select
                  id={id}
                  value={paymentChoice}
                  onChange={(event) => setPaymentChoice(event.target.value)}
                >
                  <option value="deposit">50% deposit</option>
                  <option value="full">Pay in full</option>
                </select>
              )}
            </Field>
            <button className="button" type="submit">
              Create demo reservation
            </button>
          </form>
        </section>
      )}

      {guest && (
        <section className="panel section-gap">
          <h2>My demo reservations</h2>
          {guestBookings.length === 0 ? (
            <p>No reservations in this browser yet.</p>
          ) : (
            guestBookings.map((booking) => (
              <p key={booking.id}>
                {booking.id} · {booking.roomId} · {formatDate(booking.arrival)} · {booking.status}
              </p>
            ))
          )}
          <p className="hint">
            Demo reservations are stored in this browser only; they are not sent to the server or resort.
          </p>
        </section>
      )}
    </Layout>
  );
}
