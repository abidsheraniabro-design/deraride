#!/usr/bin/env node
/**
 * Patches android/app/build.gradle so release builds are signed with the
 * permanent Dera Ride upload keystore supplied by CI environment variables:
 *
 *   ANDROID_KEYSTORE_FILE      path to the decoded keystore (repo-relative or absolute)
 *   ANDROID_KEYSTORE_PASSWORD  keystore password
 *   ANDROID_KEY_ALIAS          key alias
 *   ANDROID_KEY_PASSWORD       key password
 *
 * Run AFTER `expo prebuild` and BEFORE `./gradlew assembleRelease`:
 *   node scripts/patch-android-signing.mjs
 *
 * The script is idempotent, never embeds secrets in the Gradle file and leaves
 * minifyEnabled / shrinkResources / proguardFiles / R8 rules untouched.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(scriptDir, '..');
const gradlePath = process.argv[2]
  ? path.resolve(process.cwd(), process.argv[2])
  : path.join(repoRoot, 'android', 'app', 'build.gradle');

if (!existsSync(gradlePath)) {
  throw new Error(`Gradle file not found: ${gradlePath}. Run "expo prebuild --platform android" first.`);
}

const MARKER = '// DERA_RIDE_PERMANENT_RELEASE_SIGNING';

/** Skip over comments and quoted strings so braces inside them are ignored. */
function skipNonCode(source, index) {
  const ch = source[index];
  if (ch === '/' && source[index + 1] === '/') {
    const newline = source.indexOf('\n', index);
    return newline === -1 ? source.length : newline;
  }
  if (ch === '/' && source[index + 1] === '*') {
    const end = source.indexOf('*/', index + 2);
    return end === -1 ? source.length : end + 2;
  }
  if (ch === '"' || ch === "'") {
    let i = index + 1;
    while (i < source.length) {
      if (source[i] === '\\') {
        i += 2;
        continue;
      }
      if (source[i] === ch) return i + 1;
      i += 1;
    }
    return source.length;
  }
  return -1;
}

/**
 * Find the first block whose opening matches `header` and return the index of
 * every brace plus the match start.
 */
function findBlock(source, header, fromIndex = 0) {
  const copy = new RegExp(header.source, header.flags.includes('g') ? header.flags : `${header.flags}g`);
  copy.lastIndex = fromIndex;
  let match;
  while ((match = copy.exec(source)) !== null) {
    const open = match.index + match[0].length - 1;
    if (source[open] !== '{') continue;
    let depth = 0;
    let i = open;
    while (i < source.length) {
      const skipped = skipNonCode(source, i);
      if (skipped !== -1) {
        i = skipped;
        continue;
      }
      if (source[i] === '{') depth += 1;
      else if (source[i] === '}') {
        depth -= 1;
        if (depth === 0) {
          return { start: match.index, open, end: i };
        }
      }
      i += 1;
    }
    throw new Error(`Unbalanced braces for ${header}`);
  }
  return null;
}

function insertBeforeClosingBrace(source, block, blockText) {
  const lineStart = source.lastIndexOf('\n', block.end - 1) + 1;
  const indent = source.slice(lineStart, block.end);
  const prefix = /^\s*$/.test(indent) ? lineStart : block.end;
  const needsNewlineBefore = prefix === block.end;
  const insertion = `${needsNewlineBefore ? '\n' : ''}${blockText}${needsNewlineBefore ? '\n' : ''}`;
  return source.slice(0, prefix) + insertion + source.slice(prefix);
}

let source = readFileSync(gradlePath, 'utf8');

// 1. Ensure signingConfigs.release exists.
let signingConfigs = findBlock(source, /\bsigningConfigs\s*\{/);
if (!signingConfigs) {
  throw new Error('Could not find a signingConfigs { ... } block in android/app/build.gradle.');
}
const signingConfigsBody = source.slice(signingConfigs.open, signingConfigs.end + 1);
if (!/\brelease\s*\{/.test(signingConfigsBody)) {
  const releaseConfig = `        ${MARKER}
        release {
            // Permanent Dera Ride upload key, supplied by CI secrets at build time.
            def releaseKeystorePath = System.getenv("ANDROID_KEYSTORE_FILE") ?: "android/app/release.keystore"
            def releaseKeystoreFile = new File(releaseKeystorePath)
            if (!releaseKeystoreFile.isAbsolute()) {
                def releaseKeystoreCandidates = [
                    new File(rootProject.projectDir.parentFile, releaseKeystorePath),
                    new File(rootProject.projectDir, releaseKeystorePath),
                    new File(projectDir, releaseKeystorePath)
                ]
                releaseKeystoreFile = releaseKeystoreCandidates.find { it.exists() } ?: releaseKeystoreCandidates[0]
            }
            if (!releaseKeystoreFile.exists()) {
                throw new GradleException("Release keystore not found at " + releaseKeystoreFile.absolutePath + ". Decode ANDROID_KEYSTORE_BASE64 there and set ANDROID_KEYSTORE_FILE before building a release.")
            }
            storeFile releaseKeystoreFile
            storePassword System.getenv("ANDROID_KEYSTORE_PASSWORD") ?: ""
            keyAlias System.getenv("ANDROID_KEY_ALIAS") ?: ""
            keyPassword System.getenv("ANDROID_KEY_PASSWORD") ?: ""
            enableV1Signing true
            enableV2Signing true
            enableV3Signing true
        }
`;
  source = insertBeforeClosingBrace(source, signingConfigs, releaseConfig);
}

// 2. Point buildTypes.release at signingConfigs.release (debug stays debug).
const buildTypes = findBlock(source, /\bbuildTypes\s*\{/);
if (!buildTypes) {
  throw new Error('Could not find a buildTypes { ... } block in android/app/build.gradle.');
}
const releaseBlock = findBlock(source, /\brelease\s*\{/, buildTypes.open + 1);
if (!releaseBlock || releaseBlock.end > buildTypes.end) {
  throw new Error('Could not find release { ... } inside buildTypes in android/app/build.gradle.');
}
const releaseBody = source.slice(releaseBlock.open, releaseBlock.end + 1);
if (/signingConfig\s+signingConfigs\.release/.test(releaseBody)) {
  // Already patched.
} else if (/signingConfig\s+signingConfigs\.debug/.test(releaseBody)) {
  const patchedBody = releaseBody.replace(
    /signingConfig\s+signingConfigs\.debug/,
    'signingConfig signingConfigs.release',
  );
  source =
    source.slice(0, releaseBlock.open) + patchedBody + source.slice(releaseBlock.end + 1);
} else {
  // Insert a signingConfig line right after `release {`.
  const lineEnd = source.indexOf('\n', releaseBlock.open);
  if (lineEnd === -1) throw new Error('Malformed release { ... } block in android/app/build.gradle.');
  const signingLine = '\n            signingConfig signingConfigs.release';
  source = source.slice(0, lineEnd) + signingLine + source.slice(lineEnd);
}

// 3. Sanity checks: never break Proguard/R8 configuration.
for (const required of ['minifyEnabled', 'proguardFiles', 'proguard-rules.pro']) {
  if (!source.includes(required)) {
    throw new Error(`Refusing to write build.gradle: expected "${required}" to remain present.`);
  }
}
if (!/signingConfig\s+signingConfigs\.release/.test(source)) {
  throw new Error('Patch failed: release buildType is not using signingConfigs.release.');
}

writeFileSync(gradlePath, source, 'utf8');
console.log(
  `Patched ${path.relative(process.cwd(), gradlePath) || gradlePath}: signingConfigs.release wired to env vars; buildTypes.release uses it.`,
);
