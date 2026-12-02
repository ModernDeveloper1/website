// Read-only Supabase connection check for the NearT4sk Preview environment.
const json = (res, status, data) => {
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Cache-Control", "no-store");
  res.end(JSON.stringify(data));
};

export default async function handler(req, res) {
  if (req.method !== "GET") {
    res.setHeader("Allow", "GET");
    return json(res, 405, { error: "Method not allowed." });
  }

  const base = String(process.env.SUPABASE_URL || "").replace(/\/$/, "");
  const key = process.env.SUPABASE_ANON_KEY || process.env.SUPABASE_PUBLISHABLE_KEY || "";
  if (!base || !key) {
    return json(res, 503, {
      connected: false,
      message: "Supabase Preview environment variables are missing."
    });
  }

  try {
    const response = await fetch(base + "/rest/v1/jobs?select=id&limit=1", {
      headers: {
        apikey: key,
        Authorization: "Bearer " + key
      },
      cache: "no-store"
    });
    if (!response.ok) {
      return json(res, 503, {
        connected: false,
        message: "Supabase is configured, but the jobs table or access policy is not ready."
      });
    }
    return json(res, 200, {
      connected: true,
      database: "accessible",
      table: "jobs"
    });
  } catch {
    return json(res, 503, {
      connected: false,
      message: "Could not reach Supabase. Check the Project URL and key."
    });
  }
}
