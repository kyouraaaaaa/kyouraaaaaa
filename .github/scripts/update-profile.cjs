'use strict';

const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '../..');
const owner = 'kyouraaaaaa';
const project = 'smktiaranusaappsV2';

const escape = value => String(value).replace(/[&<>"']/g, character => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
}[character]));

async function api(endpoint, body) {
  const token = process.env.GITHUB_TOKEN;
  if (!token) throw new Error('Set GITHUB_TOKEN before refreshing the dashboard.');
  const response = await fetch(`https://api.github.com/${endpoint}`, {
    method: body ? 'POST' : 'GET',
    headers: { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json',
      'Content-Type': 'application/json', 'User-Agent': 'Profile-Dashboard',
      'X-GitHub-Api-Version': '2022-11-28' },
    ...(body ? { body: JSON.stringify(body) } : {}),
    signal: AbortSignal.timeout(30000),
  });
  const data = await response.json();
  if (!response.ok || data.errors) {
    throw new Error(`GitHub API failed (${response.status}): ${data.errors?.[0]?.message || data.message}`);
  }
  return data;
}

function replaceSection(text, name, content) {
  const start = `<!-- ${name}:start -->`;
  const end = `<!-- ${name}:end -->`;
  const from = text.indexOf(start);
  const to = text.indexOf(end, from);
  if (from < 0 || to < 0) throw new Error(`Missing README markers: ${name}`);
  return text.slice(0, from + start.length) + '\n' + content + '\n' + text.slice(to);
}

function calendarSvg(calendar, dark) {
  const palette = dark
    ? ['#161b22', '#0e4429', '#006d32', '#26a641', '#39d353']
    : ['#ebedf0', '#9be9a8', '#40c463', '#30a14e', '#216e39'];
  const levels = ['NONE', 'FIRST_QUARTILE', 'SECOND_QUARTILE', 'THIRD_QUARTILE', 'FOURTH_QUARTILE'];
  const width = calendar.weeks.length * 11 + 8;
  const rects = [];
  for (const [column, week] of calendar.weeks.entries()) {
    for (const day of week.contributionDays) {
      const row = new Date(`${day.date}T00:00:00Z`).getUTCDay();
      const color = palette[Math.max(0, levels.indexOf(day.contributionLevel))];
      rects.push(`<rect x="${4 + column * 11}" y="${4 + row * 11}" width="9" height="9" rx="2" fill="${color}"><title>${escape(day.date)}: ${day.contributionCount} contributions</title></rect>`);
    }
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="84" viewBox="0 0 ${width} 84" role="img" aria-label="${calendar.totalContributions} contributions in the last year"><title>GitHub contribution calendar for ${owner}</title>${rects.join('')}</svg>\n`;
}

async function main() {
  const query = `query($login: String!) {
    user(login: $login) {
      contributionsCollection {
        contributionCalendar {
          totalContributions
          weeks { contributionDays { date contributionCount contributionLevel } }
        }
      }
    }
  }`;
  const [graph, profileCommits, projectCommits, languages] = await Promise.all([
    api('graphql', { query, variables: { login: owner } }),
    api(`repos/${owner}/${owner}/commits?per_page=10`),
    api(`repos/${owner}/${project}/commits?per_page=10`),
    api(`repos/${owner}/${project}/languages`),
  ]);
  const calendar = graph.data?.user?.contributionsCollection?.contributionCalendar;
  if (!calendar?.weeks?.length || !Array.isArray(profileCommits) || !Array.isArray(projectCommits)) {
    throw new Error('Unexpected GitHub data shape.');
  }
  const commits = [
    ...profileCommits.map(commit => ({ ...commit, repo: 'Profile README' })),
    ...projectCommits.map(commit => ({ ...commit, repo: 'SMK Apps V2' })),
  ].filter(commit => commit.author?.login !== 'github-actions[bot]')
    .sort((a, b) => Date.parse(b.commit.committer.date) - Date.parse(a.commit.committer.date))
    .slice(0, 3);
  const commitHtml = commits.map(commit => {
    const fullTitle = commit.commit.message.split('\n')[0];
    const title = fullTitle.length > 46 ? fullTitle.slice(0, 43) + '…' : fullTitle;
    const date = commit.commit.committer.date.slice(0, 10);
    if (!commit.html_url.startsWith(`https://github.com/${owner}/`)) throw new Error('Unexpected commit URL.');
    return `<p>🟢 <a href="${escape(commit.html_url)}" title="${escape(fullTitle)}">${escape(title)}</a><br /><sub>${escape(commit.repo)} · ${date}</sub></p>`;
  }).join('\n');
  const bytes = Object.values(languages).reduce((sum, value) => sum + value, 0);
  if (!bytes) throw new Error('No project language data.');
  const dots = { TypeScript: '🔵', JavaScript: '🟡', CSS: '🟣', HTML: '🟠', Python: '🟢', Shell: '⚪' };
  const languageHtml = Object.entries(languages).sort((a, b) => b[1] - a[1]).slice(0, 3)
    .map(([name, value]) => {
      const percentage = value / bytes * 100;
      const filled = Math.max(0, Math.round(percentage / 10));
      return `<p>${dots[name] || '⚪'} <b>${escape(name)}</b> &nbsp; ${percentage.toFixed(1)}%<br /><code>${'━'.repeat(filled)}${'┄'.repeat(10 - filled)}</code></p>`;
    }).join('\n');
  let readme = fs.readFileSync(path.join(root, 'README.md'), 'utf8');
  readme = replaceSection(readme, 'contributions', `<p><sub><b>${calendar.totalContributions.toLocaleString('en-US')}</b> contributions in the last year · <a href="https://github.com/${owner}?tab=overview">View activity ↗</a></sub></p>`);
  readme = replaceSection(readme, 'commits', commitHtml);
  readme = replaceSection(readme, 'languages', languageHtml);
  readme = replaceSection(readme, 'updated', `Last updated: ${new Date().toISOString().slice(0, 10)} (UTC).`);
  // Write only after every API call and validation has succeeded.
  fs.writeFileSync(path.join(root, 'README.md'), readme);
  fs.writeFileSync(path.join(root, 'assets/contributions-light.svg'), calendarSvg(calendar, false));
  fs.writeFileSync(path.join(root, 'assets/contributions-dark.svg'), calendarSvg(calendar, true));
  console.log(`Updated dashboard: ${calendar.totalContributions} contributions, ${commits.length} recent commits, ${Object.keys(languages).length} project languages.`);
}

main().catch(error => { console.error(error.message); process.exitCode = 1; });
