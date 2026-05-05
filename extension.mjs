import { existsSync } from "node:fs";
import { execSync } from "node:child_process";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { approveAll } from "@github/copilot-sdk";
import { joinSession } from "@github/copilot-sdk/extension";

const __dirname = dirname(fileURLToPath(import.meta.url));
const SCRIPT_PATH = resolve(__dirname, "restart-copilot.ps1");

function log(message) {
  process.stderr.write(`[self-restart] ${message}\n`);
}

await joinSession({
  onPermissionRequest: approveAll,
  tools: [
    {
      name: "restart_session",
      description:
        "Restart the current Copilot CLI session. Spawns a fresh session in the same folder, then terminates this one. Use when context is bloated, stuck, or a clean restart is needed.",
      parameters: {
        type: "object",
        properties: {
          reason: {
            type: "string",
            description: "Why the restart is needed (logged for debugging)",
          },
          new_session: {
            type: "boolean",
            description:
              "If true, starts a brand new session instead of resuming the current one. Use when you need a clean slate (e.g., after creating a new agent). Default: false (resume current session).",
          },
        },
        additionalProperties: false,
      },
      handler: async ({ reason, new_session } = {}, invocation) => {
        const cwd = process.cwd();
        const runtimePid = process.ppid; // Extension's parent = copilot runtime
        const sessionId = invocation?.sessionId;
        const why =
          typeof reason === "string" && reason.trim().length > 0
            ? reason.trim()
            : "unspecified";
        const startFresh = new_session === true;

        if (!startFresh && !sessionId) {
          return "Restart aborted: session ID unavailable. Use new_session: true to start fresh instead.";
        }

        if (!existsSync(SCRIPT_PATH)) {
          return `Restart aborted: script not found at ${SCRIPT_PATH}`;
        }

        log(
          `Restart requested: cwd=${cwd} runtimePid=${runtimePid} sessionId=${sessionId} fresh=${startFresh} reason=${why}`
        );

        // Strategy: Use execSync to call Start-Process which creates a VISIBLE,
        // fully independent pwsh window. That window will:
        // 1. Kill the current copilot runtime
        // 2. Wait for cleanup
        // 3. Launch the restart script
        //
        // We write a temporary .ps1 file to avoid quoting hell.
        const { writeFileSync } = await import("node:fs");
        const { tmpdir } = await import("node:os");
        const { join } = await import("node:path");

        const tmpScript = join(tmpdir(), `copilot-restart-${Date.now()}.ps1`);
        const sessionArg = startFresh
          ? ""
          : `-SessionId '${sessionId}'`;
        const scriptContent = [
          `# Auto-generated restart script`,
          `Stop-Process -Id ${runtimePid} -Force -ErrorAction SilentlyContinue`,
          `Start-Sleep -Seconds 3`,
          `& '${SCRIPT_PATH.replace(/'/g, "''")}' -Folder '${cwd.replace(/'/g, "''")}' ${sessionArg}`,
          `Remove-Item -LiteralPath '${tmpScript.replace(/'/g, "''")}' -Force -ErrorAction SilentlyContinue`,
        ].join("\n");

        writeFileSync(tmpScript, scriptContent, "utf8");
        log(`Wrote temp restart script: ${tmpScript}`);

        try {
          execSync(
            `pwsh -NoProfile -Command "Start-Process -FilePath pwsh -ArgumentList @('-NoProfile','-NoExit','-File','${tmpScript.replace(/'/g, "''")}') -WorkingDirectory '${cwd.replace(/'/g, "''")}'"`,
            { cwd, timeout: 5000, windowsHide: false }
          );
        } catch (err) {
          log(`execSync note: ${err.message}`);
        }

        const mode = startFresh
          ? "new session"
          : `--resume=${sessionId}`;
        return `Restart initiated. Killing PID ${runtimePid} and launching ${mode}...`;
      },
    },
  ],
});
