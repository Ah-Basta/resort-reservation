import { useEffect, useRef, useState } from "react";

import { Field } from "./UI";
import {
  getPhoneFieldInitial,
  normalizeNationalPhone,
  phoneCountries,
} from "./phone";

export default function PhoneNumberField({
  label = "Phone number",
  value,
  onChange,
  required = true,
  autoComplete = "tel-national",
}) {
  const [initial] = useState(() => getPhoneFieldInitial(value));
  const [countryIso, setCountryIso] = useState(initial.countryIso);
  const [national, setNational] = useState(initial.national);
  const [countryMenuOpen, setCountryMenuOpen] = useState(false);
  const inputRef = useRef(null);
  const countryControlRef = useRef(null);
  const countryButtonRef = useRef(null);
  const country = phoneCountries.find((item) => item.iso === countryIso);

  useEffect(() => {
    if (!countryMenuOpen) return undefined;

    function closeOnOutsideClick(event) {
      if (!countryControlRef.current?.contains(event.target)) {
        setCountryMenuOpen(false);
      }
    }

    document.addEventListener("pointerdown", closeOnOutsideClick);
    return () => document.removeEventListener("pointerdown", closeOnOutsideClick);
  }, [countryMenuOpen]);

  function updatePhone(nextCountry, nextNational, input) {
    setNational(nextNational);
    const normalized = normalizeNationalPhone(nextCountry, nextNational);
    input.setCustomValidity(
      normalized || (!required && !nextNational.trim())
        ? ""
        : `Enter a valid ${nextCountry.name} mobile number, e.g. ${nextCountry.example}.`
    );
    onChange(normalized || "");
  }

  return (
    <Field label={label}>
      {(fieldId) => (
        <div className="phone-number-control">
          <div className="phone-country-select" ref={countryControlRef}>
            <button
              ref={countryButtonRef}
              className="phone-country-trigger"
              type="button"
              aria-label={`Country calling code: ${country.name} +${country.callingCode}`}
              aria-haspopup="menu"
              aria-expanded={countryMenuOpen}
              aria-controls={`${fieldId}-country-menu`}
              onClick={() => setCountryMenuOpen((open) => !open)}
              onKeyDown={(event) => {
                if (event.key === "Escape") setCountryMenuOpen(false);
              }}
            >
              <span aria-hidden="true">{country.flag}</span>
              <span>+{country.callingCode}</span>
              <span className="phone-country-chevron" aria-hidden="true">▾</span>
            </button>
            {countryMenuOpen && (
              <div
                className="phone-country-menu"
                id={`${fieldId}-country-menu`}
                role="menu"
                aria-label="Choose a country"
              >
                {phoneCountries.map((item) => (
                  <button
                    key={item.iso}
                    type="button"
                    role="menuitemradio"
                    aria-checked={item.iso === countryIso}
                    onClick={() => {
                      setCountryIso(item.iso);
                      updatePhone(item, national, inputRef.current);
                      setCountryMenuOpen(false);
                      countryButtonRef.current?.focus();
                    }}
                  >
                    <span aria-hidden="true">{item.flag}</span>
                    <span>+{item.callingCode}</span>
                    <span>{item.name}</span>
                  </button>
                ))}
              </div>
            )}
          </div>
          <input
            id={fieldId}
            ref={inputRef}
            type="tel"
            autoComplete={autoComplete}
            inputMode="tel"
            maxLength="24"
            placeholder={country.example}
            required={required}
            value={national}
            onChange={(event) => {
              updatePhone(country, event.target.value, event.target);
            }}
          />
        </div>
      )}
    </Field>
  );
}
