// Netlify serverless function — keeps your Prokerala secret out of client code.
// Reads credentials from Netlify environment variables (never hardcode them here).

exports.handler = async function (event) {
  const headers = {
    'Access-Control-Allow-Origin': '*',
    'Content-Type': 'application/json',
  };

  if (event.httpMethod !== 'POST') {
    return { statusCode: 405, headers, body: JSON.stringify({ error: 'Use POST' }) };
  }

  const CLIENT_ID = process.env.PROKERALA_CLIENT_ID;
  const CLIENT_SECRET = process.env.PROKERALA_CLIENT_SECRET;

  if (!CLIENT_ID || !CLIENT_SECRET) {
    return {
      statusCode: 500,
      headers,
      body: JSON.stringify({ error: 'Server is missing Prokerala credentials. Set PROKERALA_CLIENT_ID and PROKERALA_CLIENT_SECRET in Netlify environment variables.' }),
    };
  }

  let payload;
  try {
    payload = JSON.parse(event.body);
  } catch (e) {
    return { statusCode: 400, headers, body: JSON.stringify({ error: 'Invalid request body' }) };
  }

  const { dob, tob, lat, lon } = payload; // dob: YYYY-MM-DD, tob: HH:MM, lat/lon: numbers
  if (!dob || !tob || lat === undefined || lon === undefined) {
    return { statusCode: 400, headers, body: JSON.stringify({ error: 'Missing dob, tob, lat, or lon' }) };
  }

  try {
    // Step 1: exchange client credentials for an access token.
    const tokenRes = await fetch('https://api.prokerala.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'client_credentials',
        client_id: CLIENT_ID,
        client_secret: CLIENT_SECRET,
      }),
    });

    if (!tokenRes.ok) {
      const errText = await tokenRes.text();
      return { statusCode: 502, headers, body: JSON.stringify({ error: 'Prokerala token request failed', detail: errText }) };
    }
    const tokenData = await tokenRes.json();
    const accessToken = tokenData.access_token;

    // Step 2: request planetary positions — this is the endpoint that actually
    // includes the ascendant (birth-details does not: it only has nakshatra,
    // moon sign, and sun sign).
    // datetime must be ISO 8601 with an offset — we assume UTC here since we don't
    // resolve a real timezone for the birth location; adjust if Prokerala requires
    // a specific local offset instead.
    const datetime = `${dob}T${tob}:00+00:00`;
    const coordinates = `${lat},${lon}`;
    const url = `https://api.prokerala.com/v2/astrology/planet-position?ayanamsa=1&coordinates=${encodeURIComponent(coordinates)}&datetime=${encodeURIComponent(datetime)}`;

    const detailsRes = await fetch(url, {
      headers: { Authorization: `Bearer ${accessToken}` },
    });

    if (!detailsRes.ok) {
      const errText = await detailsRes.text();
      return { statusCode: 502, headers, body: JSON.stringify({ error: 'Prokerala planet-position request failed', detail: errText }) };
    }

    const details = await detailsRes.json();
    const planets = details?.data?.planet_position || details?.data?.planets || [];
    const ascendant = planets.find((p) => p.name === 'Ascendant');

    // Prokerala's rasi ids run 0-11 starting at Mesha (Aries), same order as
    // the western zodiac names the app displays everywhere else.
    const ZODIAC_ORDER = ['Aries', 'Taurus', 'Gemini', 'Cancer', 'Leo', 'Virgo', 'Libra', 'Scorpio', 'Sagittarius', 'Capricorn', 'Aquarius', 'Pisces'];
    const sign = ascendant ? ZODIAC_ORDER[ascendant.rasi.id] : null;

    return {
      statusCode: 200,
      headers,
      body: JSON.stringify({ sign }),
    };
  } catch (e) {
    return { statusCode: 500, headers, body: JSON.stringify({ error: 'Unexpected error', detail: String(e) }) };
  }
};
