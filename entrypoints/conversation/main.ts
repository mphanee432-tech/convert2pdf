import { chromeSource } from "../../src/poc-02-03/chrome-source";
import { launchSchema } from "../../src/poc-02-03/model";
import { traverse } from "../../src/poc-02-03/traverse";
import "./style.css";

const status = document.querySelector("#status");
const report = document.querySelector("#report");
const cancel = document.querySelector("#cancel");
const clear = document.querySelector("#clear");
if (
  !status ||
  !report ||
  !(cancel instanceof HTMLButtonElement) ||
  !(clear instanceof HTMLButtonElement)
) {
  throw new Error("Missing capture controls.");
}

const signal = new AbortController();
cancel.addEventListener("click", () => {
  signal.abort();
  cancel.disabled = true;
  status.textContent = "Cancelling capture…";
});
clear.addEventListener("click", () => {
  report.textContent = "";
  clear.hidden = true;
});

function readLaunch(hash: string) {
  try {
    return launchSchema.parse(JSON.parse(decodeURIComponent(hash.slice(1))));
  } catch {
    return null;
  }
}

const launch = readLaunch(location.hash);
history.replaceState(null, "", location.pathname);
if (!launch) {
  status.textContent =
    "Start from a synthetic fixture using the toolbar popup.";
} else {
  void navigator.locks
    .request("poc-02-03-capture", { ifAvailable: true }, async (lock) => {
      if (!lock) {
        status.textContent = "A synthetic capture is already running.";
        return;
      }
      const closing = () => signal.abort();
      window.addEventListener("pagehide", closing, { once: true });
      cancel.disabled = false;
      try {
        const result = await traverse(
          chromeSource(launch),
          signal.signal,
          ({ observed, expected, phase }) => {
            if (!signal.signal.aborted)
              status.textContent =
                "Capture " +
                phase +
                " · " +
                observed +
                (expected === null
                  ? " observed · total unknown"
                  : " of " + expected + " observed");
          },
        );
        status.textContent =
          "Capture " +
          result.outcome +
          " · " +
          result.reason +
          " · scroll " +
          result.restoration;
        report.textContent = JSON.stringify(
          { ...result, fixtureUrl: launch.url },
          null,
          2,
        );
        clear.hidden = false;
      } finally {
        cancel.disabled = true;
        window.removeEventListener("pagehide", closing);
      }
    })
    .catch(() => {
      status.textContent = "The capture page could not start a local job.";
    });
}
