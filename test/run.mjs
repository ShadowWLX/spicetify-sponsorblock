// Checks the project files, then runs test/test.html in headless Chrome.
// Set CHROME_PATH if Chrome is not found automatically.
import { execFile, execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const read = (file) => readFileSync(join(root, file), "utf8");
const fail = (message) => {
	console.error(message);
	process.exit(1);
};

const manifest = JSON.parse(read("manifest.json"));
for (const key of ["name", "description", "preview", "main", "readme"]) {
	if (!manifest[key]) fail(`manifest.json: "${key}" is missing`);
}
for (const key of ["preview", "main", "readme"]) {
	if (!existsSync(join(root, manifest[key]))) fail(`manifest.json: ${manifest[key]} does not exist`);
}
execFileSync(process.execPath, ["--check", join(root, manifest.main)], { stdio: "inherit" });

const { version } = JSON.parse(read("package.json"));
if (!read(manifest.main).includes(`const VERSION = "${version}";`)) fail(`VERSION in ${manifest.main} is not ${version}`);
if (!read("CHANGELOG.md").includes(`## [${version}]`)) fail(`CHANGELOG.md has no entry for ${version}`);

const chrome = [
	process.env.CHROME_PATH,
	"/usr/bin/google-chrome",
	"/usr/bin/chromium",
	"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
	"C:/Program Files/Google/Chrome/Application/chrome.exe",
	"C:/Program Files (x86)/Google/Chrome/Application/chrome.exe",
	"C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
].find((path) => path && existsSync(path));
if (!chrome) fail("Chrome not found, set CHROME_PATH");

const profile = mkdtempSync(join(tmpdir(), "sb-test-"));
const args = ["--headless=new", "--disable-gpu", "--no-first-run", `--user-data-dir=${profile}`, "--virtual-time-budget=60000", "--dump-dom"];
if (process.env.CI) args.push("--no-sandbox");
args.push(new URL("test.html", import.meta.url).href);

execFile(chrome, args, { timeout: 60000, maxBuffer: 1 << 24 }, (error, stdout) => {
	try {
		rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
	} catch {
		// Chrome may still hold a file on Windows; it is only a temp folder.
	}
	const report = stdout.match(/<pre id="out">([\s\S]*?)<\/pre>/)?.[1] ?? `No report. ${error ?? ""}`;
	console.log(report);
	process.exitCode = /^ALL PASSED \d+$/m.test(report) ? 0 : 1;
});
