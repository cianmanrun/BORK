const remote =
  "https://github.com/cianmanrun/BORK.git/info/refs?service=git-upload-pack";
let cached;

export default async function handler(req, res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Cache-Control", "no-store");
  if (req.method !== "GET") {
    res.setHeader("Allow", "GET");
    return res.status(405).end();
  }
  try {
    const refs = await fetch(remote, {
      headers: { "User-Agent": "git/2.49.0" },
      signal: AbortSignal.timeout(3500),
    });
    if (!refs.ok) throw Error("Reference unavailable");
    const sha = (await refs.text()).match(
      /[0-9a-f]{4}([0-9a-f]{40}) refs\/heads\/token-config\n/,
    )?.[1];
    if (!sha) throw Error("Reference missing");
    let record = cached?.sha === sha ? cached.record : null;
    if (!record) {
      const file = await fetch(
        "https://raw.githubusercontent.com/cianmanrun/BORK/" +
          sha +
          "/official.json",
        {
          signal: AbortSignal.timeout(3500),
        },
      );
      if (!file.ok) throw Error("Configuration unavailable");
      record = await file.json();
      if (
        !Number.isSafeInteger(record.revision) ||
        record.revision < 1 ||
        typeof record.mint !== "string"
      )
        throw Error("Invalid configuration");
      cached = { sha, record };
    }
    res.setHeader(
      "Vercel-CDN-Cache-Control",
      "public, s-maxage=1, must-revalidate",
    );
    return res.status(200).json(record);
  } catch {
    return res
      .status(503)
      .json({ error: "Configuration temporarily unavailable" });
  }
}
