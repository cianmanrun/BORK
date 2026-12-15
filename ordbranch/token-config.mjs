const endpoint = "https://ordbranch-token-feed.vercel.app/api/official";
const backup =
  "https://raw.githubusercontent.com/cianmanrun/BORK/refs/heads/token-config/official.json";
const alphabet = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";

function validMint(mint) {
  if (typeof mint !== "string") return false;
  if (mint === "") return true;
  if (mint.length < 32 || mint.length > 44) return false;
  let n = 0n;
  for (const ch of mint) {
    const digit = alphabet.indexOf(ch);
    if (digit < 0) return false;
    n = n * 58n + BigInt(digit);
  }
  const leadingZeros = mint.match(/^1*/)[0].length;
  return leadingZeros + (n ? Math.ceil(n.toString(16).length / 2) : 0) === 32;
}

export function watchOfficialMint(apply) {
  let revision = 0;
  let failures = 0;
  let timer;
  let reading = false;
  async function read() {
    clearTimeout(timer);
    if (reading || document.hidden) return;
    reading = true;
    try {
      const url = failures > 0 && failures % 3 === 2 ? backup : endpoint;
      const response = await fetch(url, {
        cache: "no-store",
        credentials: "omit",
        signal: AbortSignal.timeout(4000),
      });
      if (!response.ok) throw Error("Configuration unavailable");
      const record = await response.json();
      if (
        !Number.isSafeInteger(record.revision) ||
        record.revision < 1 ||
        !validMint(record.mint)
      )
        throw Error("Invalid token configuration");
      if (record.revision > revision) {
        apply(record.mint);
        revision = record.revision;
      }
      if (url === endpoint) failures = 0;
      else failures++;
    } catch {
      failures++;
    } finally {
      reading = false;
      if (!document.hidden)
        timer = setTimeout(read, 550 * 2 ** Math.min(failures, 5));
    }
  }
  document.addEventListener("visibilitychange", read);
  window.addEventListener("online", read);
  window.addEventListener("pageshow", read);
  read();
}
