const xml = require("xml");
const { mkdir, writeFile } = require("fs/promises");

const baseUrl = "https://storage.googleapis.com/flutter_infra_release/releases";
const siteUrl = "https://cordea.jp/flutter-release-rss";

const platforms = {
  windows: "Windows",
  macos: "macOS",
  linux: "Linux",
};

// Keep feeds small; readers only need recent history.
const maxItems = 50;

async function fetchReleases(os) {
  const response = await fetch(`${baseUrl}/releases_${os}.json`);
  if (!response.ok) {
    throw new Error(
      `Failed to fetch releases for ${os}: ${response.status} ${response.statusText}`,
    );
  }
  const data = await response.json();
  return data["releases"];
}

// The archive lists one entry per architecture (e.g. x64 and arm64 on macOS).
// Merge them so each release appears once in the feed.
function groupReleases(releases) {
  const groups = new Map();
  for (const release of releases) {
    const key = `${release["channel"]}-${release["hash"]}-${release["version"]}`;
    let group = groups.get(key);
    if (!group) {
      group = {
        version: release["version"],
        channel: release["channel"],
        hash: release["hash"],
        dartSdkVersion: release["dart_sdk_version"],
        date: new Date(release["release_date"]),
        archives: [],
      };
      groups.set(key, group);
    }
    const date = new Date(release["release_date"]);
    if (date < group.date) {
      group.date = date;
    }
    group.archives.push({
      arch: release["dart_sdk_arch"] ?? "x64",
      url: `${baseUrl}/${release["archive"]}`,
      sha256: release["sha256"],
    });
  }
  return [...groups.values()].sort((a, b) => b.date - a.date);
}

function escapeHtml(s) {
  return String(s)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function buildDescription(release) {
  const archives = release.archives
    .map(
      (a) =>
        `<li><a href="${escapeHtml(a.url)}">${escapeHtml(a.arch)}</a> ` +
        `(SHA-256: <code>${escapeHtml(a.sha256)}</code>)</li>`,
    )
    .join("");
  return (
    `<p>Flutter ${escapeHtml(release.version)} (${escapeHtml(
      release.channel,
    )})</p>` +
    `<ul>` +
    `<li>Dart SDK: ${escapeHtml(release.dartSdkVersion)}</li>` +
    `<li>Commit: <a href="https://github.com/flutter/flutter/commit/${escapeHtml(
      release.hash,
    )}">` +
    `<code>${escapeHtml(release.hash)}</code></a></li>` +
    `</ul>` +
    `<p>Downloads:</p><ul>${archives}</ul>`
  );
}

function buildItem(os, release) {
  return {
    item: [
      {
        title: `Flutter ${release.version} (${release.channel}) has been released`,
      },
      { link: `https://docs.flutter.dev/release/archive?tab=${os}` },
      { description: buildDescription(release) },
      { category: release.channel },
      {
        guid: [
          { _attr: { isPermaLink: "false" } },
          `flutter-${os}-${release.channel}-${release.version}-${release.hash}`,
        ],
      },
      // RSS 2.0 requires RFC 822 dates.
      { pubDate: release.date.toUTCString() },
    ],
  };
}

function buildRss({ title, description, fileName, items }) {
  const rss = [
    {
      rss: [
        {
          _attr: {
            version: "2.0",
            "xmlns:atom": "http://www.w3.org/2005/Atom",
          },
        },
        {
          channel: [
            { title },
            { link: "https://docs.flutter.dev/release/archive" },
            { description },
            { language: "en" },
            {
              "atom:link": {
                _attr: {
                  href: `${siteUrl}/${fileName}`,
                  rel: "self",
                  type: "application/rss+xml",
                },
              },
            },
            { lastBuildDate: new Date().toUTCString() },
            { ttl: 60 * 24 },
            ...items,
          ],
        },
      ],
    },
  ];
  return xml(rss, { declaration: true });
}

async function writeFeed(feed) {
  await writeFile(`dist/${feed.fileName}`, buildRss(feed));
}

(async function () {
  await mkdir("dist", { recursive: true });
  for (const [os, name] of Object.entries(platforms)) {
    const releases = groupReleases(await fetchReleases(os));

    await writeFeed({
      title: `Flutter releases for ${name}`,
      description: `Unofficial feed of Flutter SDK releases (all channels) for ${name}.`,
      fileName: `releases_${os}.xml`,
      items: releases.slice(0, maxItems).map((r) => buildItem(os, r)),
    });

    await writeFeed({
      title: `Flutter stable releases for ${name}`,
      description: `Unofficial feed of Flutter SDK stable releases for ${name}.`,
      fileName: `releases_${os}_stable.xml`,
      items: releases
        .filter((r) => r.channel === "stable")
        .slice(0, maxItems)
        .map((r) => buildItem(os, r)),
    });
  }
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
