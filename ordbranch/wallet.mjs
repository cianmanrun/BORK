import { createInscription } from "sats-connect";
export async function publish(content) {
  const provider =
    window.XverseProviders?.BitcoinProvider || window.BitcoinProvider;
  if (typeof provider?.createInscription !== "function")
    throw Error(
      "Open this site with Xverse installed, or download the package and use ord.",
    );
  let tx;
  await createInscription({
    getProvider: async () => provider,
    payload: {
      network: { type: "Mainnet" },
      contentType: "application/json",
      payloadType: "PLAIN_TEXT",
      content,
    },
    onFinish: (receipt) => {
      tx = receipt.txId;
    },
    onCancel: () => {},
  });
  if (!/^[0-9a-f]{64}$/i.test(tx || ""))
    throw Error(
      "No submission receipt was returned. Check your wallet activity before retrying.",
    );
  return tx.toLowerCase();
}
