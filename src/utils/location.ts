import * as Location from "expo-location";

export type ClockInLocation = {
  latitude: number;
  longitude: number;
  address: string;
  formattedCoords: string;
};

function formatAddressParts(place: Location.LocationGeocodedAddress): string | null {
  // Combine street number + street name if both exist, avoiding duplicate strings
  const streetLine = [place.streetNumber, place.street]
    .map((part) => part?.trim())
    .filter(Boolean)
    .join(" ");

  const primaryLine = streetLine || place.name?.trim() || null;
  const parts = [
    primaryLine,
    place.city?.trim() || null,
    place.region?.trim() || null,
    place.postalCode?.trim() || null,
  ].filter(Boolean);

  return parts.length > 0 ? parts.join(", ") : null;
}

export async function getClockInLocation(): Promise<ClockInLocation> {
  const { status } = await Location.requestForegroundPermissionsAsync();
  if (status !== "granted") {
    throw new Error("Location permission is required to clock in.");
  }

  const position = await Location.getCurrentPositionAsync({
    accuracy: Location.Accuracy.Balanced,
  });

  const { latitude, longitude } = position.coords;
  const formattedCoords = `${latitude.toFixed(6)}, ${longitude.toFixed(6)}`;

  let address = formattedCoords;
  try {
    const places = await Location.reverseGeocodeAsync({ latitude, longitude });
    if (places.length > 0) {
      const formatted = formatAddressParts(places[0]);
      if (formatted) {
        address = formatted;
      }
    }
  } catch {
    // Keep coordinate fallback when reverse geocoding is unavailable or fails
  }

  return {
    latitude,
    longitude,
    address,
    formattedCoords,
  };
}