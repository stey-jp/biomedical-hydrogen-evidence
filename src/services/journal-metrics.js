const refreshIntervalMs = 30 * 24 * 60 * 60 * 1000;

export function currentMetricYear(now = Date.now()) {
  return new Date(now).getUTCFullYear() - 1;
}

function wait(milliseconds) {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

export async function refreshJournalMetrics({
  repository,
  client,
  now = Date.now,
  waitImpl = wait,
  limit = 12,
}) {
  if (!client.configured) return { configured: false, refreshed: 0 };
  const timestamp = now();
  const metricYear = currentMetricYear(timestamp);
  const refreshedAt = new Date(timestamp).toISOString();
  const staleBefore = new Date(timestamp - refreshIntervalMs).toISOString();
  const queue = await repository.getJournalMetricRefreshQueue({ metricYear, staleBefore, limit });
  let refreshed = 0;
  let failed = 0;
  for (const [index, row] of queue.entries()) {
    if (index) await waitImpl(1_100);
    let result;
    try {
      result = await client.lookup(row.journal);
    } catch {
      result = null;
    }
    if (!result) {
      failed++;
      continue;
    }
    await repository.saveJournalMetrics([{
      lookupTitleKey: row.lookup_title_key,
      lookupTitle: row.journal,
      matchedJournalTitle: result.journalTitle,
      metricType: "openalex_2yr_mean_citedness",
      metricValue: result.metricValue,
      metricYear,
      source: "openalex",
      sourceJournalId: result.sourceJournalId,
      sourceUrl: result.sourceUrl,
      sourceUpdatedAt: result.sourceUpdatedAt,
      matchStatus: result.matchStatus,
      refreshedAt,
    }]);
    refreshed++;
  }
  return { configured: true, metricYear, queued: queue.length, refreshed, failed };
}
