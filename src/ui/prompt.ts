const TITLE_PREFIX = /^Please write a brief title for the following (request|conversation):/i;

export function isTitleRequest(text: string): boolean {
  return TITLE_PREFIX.test(text.trim());
}

export function cleanUserPrompt(text: string): string {
  let value = text;
  value = value.replace(/<system_reminder>[\s\S]*?<\/system_reminder>/gi, '');
  value = value.replace(/<workspace_info>[\s\S]*?<\/workspace_info>/gi, '');
  value = value.replace(/<current_datetime>[\s\S]*?<\/current_datetime>/gi, '');
  value = value.replace(/<environment_details>[\s\S]*?<\/environment_details>/gi, '');
  value = value.replace(/<tagged_files>[\s\S]*?<\/tagged_files>/gi, '');
  value = value.replace(/\[[^\]]*\]\(file:\/\/\/[^)]+\)/gi, '');
  value = value.replace(/Initial workspace structure[\s\S]*$/i, '');
  value = value.replace(/Image file at path[\s\S]*$/i, '');
  value = value.replace(/You have not yet marked the task as complete[\s\S]*$/i, '');
  value = value.replace(/IMPORTANT: Do NOT call task_complete[\s\S]*$/i, '');
  value = value.replace(/This snapshot may be truncated or stale[\s\S]*$/i, '');
  value = value.replace(/Please write a brief title for the following[\s\S]*$/i, '');
  return value.replace(/\n{3,}/g, '\n\n').trim();
}

export function titleFromRequest(text: string): string | undefined {
  if (!isTitleRequest(text)) {
    return undefined;
  }

  let body = text.replace(TITLE_PREFIX, '').trim();
  const userRequest = body.match(/User request:\s*([\s\S]*?)\n\s*Agent response:/i);
  if (userRequest) {
    body = userRequest[1];
  }

  body = cleanUserPrompt(body);
  body = body
    .replace(/Its current title is:[\s\S]*$/i, '')
    .replace(/Reply with that same title[\s\S]*$/i, '')
    .trim();

  const line = body.split('\n').map(part => part.trim()).find(Boolean) ?? 'ChatGPT';
  return line.replace(/^[#>*\-\s]+/, '').slice(0, 80) || 'ChatGPT';
}
