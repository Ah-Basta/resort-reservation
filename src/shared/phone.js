export const phoneCountries = [
  {
    iso: "PH",
    name: "Philippines",
    flag: "🇵🇭",
    callingCode: "63",
    nationalPattern: /^9\d{9}$/,
    example: "0912 345 6789",
  },
  {
    iso: "US",
    name: "United States",
    flag: "🇺🇸",
    callingCode: "1",
    nationalPattern: /^[2-9]\d{2}[2-9]\d{6}$/,
    example: "(212) 555-0123",
  },
  {
    iso: "GB",
    name: "United Kingdom",
    flag: "🇬🇧",
    callingCode: "44",
    nationalPattern: /^7\d{9}$/,
    example: "07123 456789",
  },
  {
    iso: "AU",
    name: "Australia",
    flag: "🇦🇺",
    callingCode: "61",
    nationalPattern: /^4\d{8}$/,
    example: "0412 345 678",
  },
  {
    iso: "SG",
    name: "Singapore",
    flag: "🇸🇬",
    callingCode: "65",
    nationalPattern: /^[89]\d{7}$/,
    example: "9123 4567",
  },
];

function countryFromInternational(value) {
  const digits = String(value || "").replace(/\D/g, "");
  return phoneCountries.find((country) =>
    digits.startsWith(country.callingCode)
  ) || phoneCountries[0];
}

function formatNationalDisplay(country, national) {
  if (country.iso === "PH" && national.length === 10) {
    return `0${national.slice(0, 3)} ${national.slice(3, 6)} ${national.slice(6)}`;
  }
  if (country.iso === "US") {
    if (national.length === 10) {
      return `(${national.slice(0, 3)}) ${national.slice(3, 6)}-${national.slice(6)}`;
    }
  }
  if (country.iso === "GB" && national.length === 10) {
    return `0${national.slice(0, 4)} ${national.slice(4)}`;
  }
  if (country.iso === "AU" && national.length === 9) {
    return `04${national.slice(1, 3)} ${national.slice(3, 6)} ${national.slice(6)}`;
  }
  if (country.iso === "SG" && national.length === 8) {
    return `${national.slice(0, 4)} ${national.slice(4)}`;
  }
  return national;
}

export function getPhoneFieldInitial(value) {
  const country = countryFromInternational(value);
  let national = String(value || "").replace(/\D/g, "");
  if (national.startsWith(country.callingCode)) {
    national = national.slice(country.callingCode.length);
  }
  if (country.iso === "PH" || country.iso === "GB" || country.iso === "AU") {
    national = national.replace(/^0/, "");
  }
  return {
    countryIso: country.iso,
    national: formatNationalDisplay(country, national),
  };
}

export function normalizeNationalPhone(country, value) {
  let digits = String(value || "").replace(/\D/g, "");
  if (digits.startsWith(country.callingCode)) {
    const withCallingCode = phoneCountries.find((item) =>
      item.callingCode === country.callingCode &&
      item.nationalPattern.test(digits.slice(item.callingCode.length))
    );
    if (withCallingCode) digits = digits.slice(country.callingCode.length);
  }
  if (country.iso === "PH" || country.iso === "GB" || country.iso === "AU") {
    digits = digits.replace(/^0/, "");
  }
  if (!country.nationalPattern.test(digits)) return null;
  return `+${country.callingCode}${digits}`;
}

export function formatInternationalPhone(value) {
  const country = countryFromInternational(value);
  const digits = String(value || "").replace(/\D/g, "");
  const national = digits.startsWith(country.callingCode)
    ? digits.slice(country.callingCode.length)
    : digits;
  if (country.iso === "PH" && national.length === 10) {
    return `+63 ${national}`;
  }
  if (country.iso === "US" && national.length === 10) {
    return `+1 (${national.slice(0, 3)}) ${national.slice(3, 6)}-${national.slice(6)}`;
  }
  if (country.iso === "GB" && national.length === 10) {
    return `+44 ${national.slice(0, 4)} ${national.slice(4)}`;
  }
  if (country.iso === "AU" && national.length === 9) {
    return `+61 4${national.slice(1, 4)} ${national.slice(4, 7)} ${national.slice(7)}`;
  }
  if (country.iso === "SG" && national.length === 8) {
    return `+65 ${national.slice(0, 4)} ${national.slice(4)}`;
  }
  return String(value || "");
}
