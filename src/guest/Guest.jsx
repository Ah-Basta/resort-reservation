import { useEffect, useState } from "react";
import { apiGet, apiPost, getSession } from "../auth/api";
import {
  addDays,
  formatDate,
  localToday,
  nights,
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
  const [rooms, setRooms] = useState([]);
  const [search, setSearch] = useState(defaultSearch);
  const [appliedSearch, setAppliedSearch] =
    useState(defaultSearch);
  const [error, setError] = useState("");
  const [guest, setGuest] = useState(null);
  const [inventoryLoading, setInventoryLoading] = useState(true);
  const [selectedRoom, setSelectedRoom] = useState(null);
  const [bookingDates, setBookingDates] = useState(defaultSearch);
  const [bookingComplete, setBookingComplete] = useState(null);

  async function loadAvailability(filters) {
    const params = new URLSearchParams({
      arrival: filters.arrival,
      departure: filters.departure,
      guests: filters.guests,
    });
    const response = await apiGet(`guest/accommodations?${params}`);
    setRooms(response.accommodations);
  }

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

    Promise.all([
      getSession(),
      apiGet(
        `guest/accommodations?${new URLSearchParams({
          arrival: defaultSearch.arrival,
          departure: defaultSearch.departure,
          guests: defaultSearch.guests,
        })}`
      ),
    ])
      .then(([{ user }, { accommodations }]) => {
        if (!active) return;
        setRooms(accommodations);
        setInventoryLoading(false);
        if (user?.role === "guest") {
          setGuest(user);
          const room = accommodations.find(
            (item) => String(item.id) === pendingRoomId
          );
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
        if (active) {
          setError(problem.message);
          setInventoryLoading(false);
        }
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
    .map((room) => ({
      room,
      available: room.available,
      nextOpening: room.next_opening,
    }))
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

  async function checkAvailability(event) {
    event.preventDefault();
    setError("");

    if (
      search.category !== "Lounge room" &&
      search.departure <= search.arrival
    ) {
      setError("Check-out must be later than check-in.");
      return;
    }

    setInventoryLoading(true);
    try {
      await loadAvailability(search);
      setAppliedSearch({ ...search });
    } catch (problem) {
      setError(problem.message);
    } finally {
      setInventoryLoading(false);
    }
  }

  async function viewNextOpening(room, arrival) {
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
    setInventoryLoading(true);
    setError("");
    try {
      await loadAvailability(nextSearch);
      setAppliedSearch(nextSearch);
    } catch (problem) {
      setError(problem.message);
    } finally {
      setInventoryLoading(false);
    }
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
      window.location.hash = "#/sign-in";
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

  async function submitBooking(event) {
    event.preventDefault();
    setError("");

    setInventoryLoading(true);
    try {
      const response = await apiPost("guest/reservations", {
        accommodation_id: selectedRoom.id,
        arrival: bookingDates.arrival,
        departure: selectedRoom.type === "Spot"
          ? bookingDates.arrival
          : bookingDates.departure,
        guests: bookingDates.guests,
      });
      setBookingComplete(response.reservation);
      setSelectedRoom(null);
      await loadAvailability(appliedSearch);
    } catch (problem) {
      setError(problem.message);
    } finally {
      setInventoryLoading(false);
    }
  }

  const nameParts = guest?.full_name.trim().split(/\s+/).filter(Boolean) || [];
  const firstName = nameParts[0] || "";
  const accountBadge = firstName.length <= 5
    ? firstName
    : nameParts.map((part) => part[0]).join("").slice(0, 3).toUpperCase();

  return (
    <Layout
      mobile={mobile}
      workspaceName={accountBadge}
      accountName={guest?.full_name}
    >
      {error && <Notice error>{error}</Notice>}
      <PageHeading
        title="Find your stay"
        subtitle="Browse accommodation, compare capacity, and check availability before you book."
      />
      {!guest && (
        <div className="guest-access-links">
          <a className="button secondary small" href="#/sign-in">
            Sign in
          </a>
          <a className="button small" href="#/guest-register">
            Sign up
          </a>
        </div>
      )}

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
        {inventoryLoading && rooms.length === 0 ? (
          <p>Loading accommodations…</p>
        ) : results.map(({ room, available, nextOpening }) => (
          <article className="stay-card" key={room.id}>
            <div className="stay-image-wrap">
              {room.image ? (
                <img
                  className="stay-image"
                  src={room.image}
                  alt={`${room.name} accommodation`}
                  loading="lazy"
                />
              ) : (
                <div
                  className="stay-image-placeholder"
                  role="img"
                  aria-label="No image available"
                >
                  Image coming soon
                </div>
              )}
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

        {!inventoryLoading && results.length === 0 && (
          <p className="empty">
            No stays match those filters. Try other dates, a different
            type, or fewer guests.
          </p>
        )}
      </section>

      {error && <Notice error>{error}</Notice>}

      {bookingComplete && (
        <section className="panel section-gap" role="status">
          <h2>Reservation confirmed</h2>
          <p>
            Reference {bookingComplete.reference_code} for {bookingComplete.accommodation_name}.
            {" "}Total: {formatMoney(Number(bookingComplete.total_price))}.
            {" "}No payment has been collected.
          </p>
        </section>
      )}

      {selectedRoom && guest && (
        <section className="panel section-gap">
          <div className="section-title">
            <div>
              <h2>Reserve {selectedRoom.name}</h2>
              <p>
                Your booking will be saved to the resort reservation system.
                Payment is not collected online.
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
            <p>
              Guest: {guest.full_name} ({guest.email})
            </p>
            <button className="button" type="submit" disabled={inventoryLoading}>
              Confirm reservation
            </button>
          </form>
        </section>
      )}

    </Layout>
  );
}
