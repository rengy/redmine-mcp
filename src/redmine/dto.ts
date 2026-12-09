import type {
  Attachment,
  CustomFieldDefinition,
  CustomFieldValue,
  IssueCategory,
  IssueRelation,
  IssueStatusRef,
  IssueSummary,
  Journal,
  JournalDetail,
  Membership,
  Priority,
  Project,
  ProjectRef,
  Status,
  Tracker,
  User,
  Version,
  WikiPage,
  WikiPageSummary,
} from '../contracts/types.js';

type Raw = Record<string, unknown>;

export function asRecord(value: unknown): Raw | undefined {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Raw) : undefined;
}

export function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

export function asString(value: unknown): string | undefined {
  if (typeof value === 'string') return value;
  if (typeof value === 'number') return String(value);
  return undefined;
}

export function asNumber(value: unknown): number | undefined {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim() !== '' && Number.isFinite(Number(value))) return Number(value);
  return undefined;
}

export function asBoolean(value: unknown): boolean | undefined {
  if (typeof value === 'boolean') return value;
  if (value === 'true') return true;
  if (value === 'false') return false;
  return undefined;
}

export function asIdName(value: unknown): { id: number; name: string } | undefined {
  const record = asRecord(value);
  if (!record) return undefined;
  const id = asNumber(record.id);
  if (id === undefined) return undefined;
  return { id, name: asString(record.name) ?? String(id) };
}

export function asStatusRef(value: unknown): IssueStatusRef | undefined {
  const record = asRecord(value);
  if (!record) return undefined;
  const id = asNumber(record.id);
  if (id === undefined) return undefined;
  return { id, name: asString(record.name) ?? String(id), is_closed: asBoolean(record.is_closed) ?? false };
}

function asProjectRef(value: unknown): ProjectRef | undefined {
  const record = asRecord(value);
  if (!record) return undefined;
  const id = asNumber(record.id);
  if (id === undefined) return undefined;
  return { id, name: asString(record.name) ?? String(id) };
}

function optionalName(value: unknown): { id: number; name: string } | null | undefined {
  if (value === null) return null;
  return asIdName(value);
}

export function mapCustomFieldValues(value: unknown): CustomFieldValue[] {
  return asArray(value).flatMap((item) => {
    const record = asRecord(item);
    if (!record) return [];
    const id = asNumber(record.id);
    if (id === undefined) return [];
    const rawValue = record.value;
    const normalized: string | string[] | null =
      rawValue === null || rawValue === undefined
        ? null
        : Array.isArray(rawValue)
          ? rawValue.map((entry) => String(entry))
          : String(rawValue);
    return [
      {
        id,
        name: asString(record.name) ?? String(id),
        value: normalized,
        ...(record.multiple !== undefined ? { multiple: asBoolean(record.multiple) } : {}),
      },
    ];
  });
}

export function mapTracker(value: unknown): Tracker | undefined {
  const record = asRecord(value);
  if (!record) return undefined;
  const id = asNumber(record.id);
  if (id === undefined) return undefined;
  const defaultStatus = asIdName(record.default_status);
  const fields = asArray(record.enabled_standard_fields).map((item) => String(item));
  return {
    id,
    name: asString(record.name) ?? String(id),
    description: (asString(record.description) ?? null) as string | null,
    ...(defaultStatus ? { default_status: defaultStatus } : {}),
    ...(fields.length > 0 ? { enabled_standard_fields: fields } : {}),
  };
}

export function mapStatus(value: unknown): Status | undefined {
  const record = asRecord(value);
  if (!record) return undefined;
  const id = asNumber(record.id);
  if (id === undefined) return undefined;
  return {
    id,
    name: asString(record.name) ?? String(id),
    is_closed: asBoolean(record.is_closed) ?? false,
    description: (asString(record.description) ?? null) as string | null,
  };
}

export function mapPriority(value: unknown): Priority | undefined {
  const record = asRecord(value);
  if (!record) return undefined;
  const id = asNumber(record.id);
  if (id === undefined) return undefined;
  return {
    id,
    name: asString(record.name) ?? String(id),
    ...(record.is_default !== undefined ? { is_default: asBoolean(record.is_default) } : {}),
    ...(record.active !== undefined ? { active: asBoolean(record.active) } : {}),
  };
}

export function mapUser(value: unknown): User | undefined {
  const record = asRecord(value);
  if (!record) return undefined;
  const id = asNumber(record.id);
  if (id === undefined) return undefined;
  const firstname = asString(record.firstname) ?? '';
  const lastname = asString(record.lastname) ?? '';
  const display = `${lastname}${firstname}`.trim();
  const groups = asArray(record.groups).flatMap((item) => {
    const ref = asIdName(item);
    return ref ? [ref] : [];
  });
  const fields = mapCustomFieldValues(record.custom_fields);
  return {
    id,
    ...(asString(record.login) ? { login: asString(record.login) } : {}),
    ...(firstname ? { firstname } : {}),
    ...(lastname ? { lastname } : {}),
    ...(display ? { display_name: display } : {}),
    ...(asString(record.mail) ? { mail: asString(record.mail) } : {}),
    ...(record.admin !== undefined ? { admin: asBoolean(record.admin) } : {}),
    ...(asNumber(record.status) !== undefined ? { status: asNumber(record.status) } : {}),
    ...(asString(record.created_on) ? { created_on: asString(record.created_on) } : {}),
    ...(asString(record.updated_on) ? { updated_on: asString(record.updated_on) } : {}),
    ...(record.last_login_on === null
      ? { last_login_on: null }
      : asString(record.last_login_on)
        ? { last_login_on: asString(record.last_login_on) }
        : {}),
    ...(fields.length > 0 ? { custom_fields: fields } : {}),
    ...(groups.length > 0 ? { groups } : {}),
  };
}

export function mapProject(value: unknown): Project | undefined {
  const record = asRecord(value);
  if (!record) return undefined;
  const id = asNumber(record.id);
  if (id === undefined) return undefined;

  const project: Project = { id, name: asString(record.name) ?? String(id) };
  const identifier = asString(record.identifier);
  if (identifier) project.identifier = identifier;
  if (record.description !== undefined) project.description = asString(record.description) ?? '';
  const status = asNumber(record.status);
  if (status !== undefined) project.status = status;
  const isPublic = asBoolean(record.is_public);
  if (isPublic !== undefined) project.is_public = isPublic;
  const parent = asProjectRef(record.parent);
  if (parent) project.parent = parent;
  const defaultVersion = asIdName(record.default_version);
  if (defaultVersion) project.default_version = defaultVersion;
  const createdOn = asString(record.created_on);
  if (createdOn) project.created_on = createdOn;
  const updatedOn = asString(record.updated_on);
  if (updatedOn) project.updated_on = updatedOn;
  return project;
}

export function mapVersion(value: unknown): Version | undefined {
  const record = asRecord(value);
  if (!record) return undefined;
  const id = asNumber(record.id);
  if (id === undefined) return undefined;
  const status = asString(record.status);
  const version: Version = {
    id,
    name: asString(record.name) ?? String(id),
    status: status === 'closed' || status === 'locked' ? status : 'open',
  };
  const description = asString(record.description);
  if (description) version.description = description;
  if (record.due_date === null) version.due_date = null;
  else {
    const dueDate = asString(record.due_date);
    if (dueDate) version.due_date = dueDate;
  }
  if (record.effective_date === null) version.effective_date = null;
  else {
    const effectiveDate = asString(record.effective_date);
    if (effectiveDate) version.effective_date = effectiveDate;
  }
  const sharing = asString(record.sharing);
  if (sharing) version.sharing = sharing;
  const project = asProjectRef(record.project);
  if (project) version.project = project;
  const createdOn = asString(record.created_on);
  if (createdOn) version.created_on = createdOn;
  const updatedOn = asString(record.updated_on);
  if (updatedOn) version.updated_on = updatedOn;
  return version;
}

export function mapCustomFieldDefinition(value: unknown): CustomFieldDefinition | undefined {
  const record = asRecord(value);
  if (!record) return undefined;
  const id = asNumber(record.id);
  if (id === undefined) return undefined;

  const field: CustomFieldDefinition = { id, name: asString(record.name) ?? String(id) };
  const customizedType = asString(record.customized_type);
  if (customizedType) field.customized_type = customizedType;
  const fieldFormat = asString(record.field_format);
  if (fieldFormat) field.field_format = fieldFormat;
  const isRequired = asBoolean(record.is_required);
  if (isRequired !== undefined) field.is_required = isRequired;
  const isFilter = asBoolean(record.is_filter);
  if (isFilter !== undefined) field.is_filter = isFilter;
  const editable = asBoolean(record.editable);
  if (editable !== undefined) field.editable = editable;
  const isForAll = asBoolean(record.is_for_all);
  if (isForAll !== undefined) field.is_for_all = isForAll;
  if (record.default_value !== undefined) field.default_value = record.default_value;

  const possible = asArray(record.possible_values).flatMap((item) => {
    const entry = asRecord(item);
    if (!entry) return [];
    const raw = entry.value;
    const label = asString(entry.label);
    const value = raw === null || raw === undefined ? '' : String(raw);
    return [{ value, ...(label ? { label } : {}) }];
  });
  if (possible.length > 0) field.possible_values = possible;

  const projects = asArray(record.projects).flatMap((item) => {
    const ref = asProjectRef(item);
    return ref ? [ref] : [];
  });
  if (projects.length > 0) field.projects = projects;

  const roles = asArray(record.roles).flatMap((item) => {
    const ref = asIdName(item);
    return ref ? [ref] : [];
  });
  if (roles.length > 0) field.roles = roles;

  return field;
}

export function mapIssueCategory(value: unknown): IssueCategory | undefined {
  const record = asRecord(value);
  if (!record) return undefined;
  const id = asNumber(record.id);
  if (id === undefined) return undefined;
  const assignedTo = optionalName(record.assigned_to);
  return {
    id,
    name: asString(record.name) ?? String(id),
    ...(asProjectRef(record.project) ? { project: asProjectRef(record.project) } : {}),
    ...(assignedTo !== undefined ? { assigned_to: assignedTo } : {}),
  };
}

export function mapMembership(value: unknown): Membership | undefined {
  const record = asRecord(value);
  if (!record) return undefined;
  const id = asNumber(record.id);
  if (id === undefined) return undefined;
  const principal = asRecord(record.principal);
  const roles = asArray(record.roles).flatMap((item) => {
    const ref = asIdName(item);
    return ref ? [ref] : [];
  });
  return {
    id,
    ...(asProjectRef(record.project) ? { project: asProjectRef(record.project) } : {}),
    ...(principal
      ? {
          principal: {
            id: asNumber(principal.id) ?? 0,
            name: asString(principal.name) ?? '',
            ...(asString(principal.type) ? { type: asString(principal.type) } : {}),
          },
        }
      : {}),
    ...(asIdName(record.user) ? { user: asIdName(record.user) } : {}),
    ...(asIdName(record.group) ? { group: asIdName(record.group) } : {}),
    ...(roles.length > 0 ? { roles } : {}),
  };
}

export function mapWikiPageSummary(value: unknown): WikiPageSummary | undefined {
  const record = asRecord(value);
  if (!record) return undefined;
  const title = asString(record.title);
  if (!title) return undefined;
  const parent = asRecord(record.parent);
  const parentTitle = parent ? asString(parent.title) : undefined;
  const project = asProjectRef(record.project);
  return {
    title,
    version: asNumber(record.version) ?? 1,
    ...(parentTitle ? { parent: { title: parentTitle } } : { parent: null }),
    // 7.0+ 才有；6.x 缺失属正常
    ...(project ? { project } : {}),
    ...(asString(record.created_on) ? { created_on: asString(record.created_on) } : {}),
    ...(asString(record.updated_on) ? { updated_on: asString(record.updated_on) } : {}),
  };
}

export function mapWikiPage(value: unknown, options: { baseUrl: string; maxChars?: number }): WikiPage | undefined {
  const record = asRecord(value);
  if (!record) return undefined;
  const summary = mapWikiPageSummary(record);
  if (!summary) return undefined;
  const text = asString(record.text) ?? '';
  const max = options.maxChars ?? 50_000;
  const truncated = text.length > max;
  return {
    ...summary,
    ...(asIdName(record.author) ? { author: asIdName(record.author) } : {}),
    ...(asString(record.comments) ? { comments: asString(record.comments) } : {}),
    ...(text ? { text: truncated ? text.slice(0, max) : text } : {}),
    ...(truncated ? { text_truncated: true, text_total_chars: text.length } : {}),
    url: `${options.baseUrl}/projects/${encodeURIComponent(String(summary.project?.id ?? ''))}/wiki/${summary.title}`,
  };
}

export function mapAttachment(value: unknown, options: { baseUrl: string }): Attachment | undefined {
  const record = asRecord(value);
  if (!record) return undefined;
  const id = asNumber(record.id);
  if (id === undefined) return undefined;
  return {
    id,
    filename: asString(record.filename) ?? String(id),
    filesize: asNumber(record.filesize) ?? 0,
    content_type: asString(record.content_type) ?? 'application/octet-stream',
    description: asString(record.description) ?? '',
    ...(asIdName(record.author) ? { author: asIdName(record.author) } : {}),
    created_on: asString(record.created_on) ?? '',
    ...(asString(record.content_url) ? { content_url: asString(record.content_url) } : {}),
    download_url: `${options.baseUrl}/attachments/download/${id}`,
  };
}

export function mapJournalDetail(value: unknown): JournalDetail | undefined {
  const record = asRecord(value);
  if (!record) return undefined;
  const property = asString(record.property);
  const name = asString(record.name);
  if (!property || !name) return undefined;
  return {
    property: property as JournalDetail['property'],
    name,
    old_value: record.old_value === null || record.old_value === undefined ? null : String(record.old_value),
    new_value: record.new_value === null || record.new_value === undefined ? null : String(record.new_value),
  };
}

export function mapJournal(value: unknown): Journal | undefined {
  const record = asRecord(value);
  if (!record) return undefined;
  const id = asNumber(record.id);
  if (id === undefined) return undefined;
  const details = asArray(record.details).flatMap((item) => {
    const mapped = mapJournalDetail(item);
    return mapped ? [mapped] : [];
  });
  return {
    id,
    ...(asIdName(record.user) ? { user: asIdName(record.user) } : {}),
    ...(asString(record.notes) ? { notes: asString(record.notes) } : {}),
    ...(record.private_notes !== undefined ? { private_notes: asBoolean(record.private_notes) } : {}),
    created_on: asString(record.created_on) ?? '',
    ...(asString(record.updated_on) ? { updated_on: asString(record.updated_on) } : {}),
    ...(details.length > 0 ? { details } : {}),
  };
}

export function mapIssueRelation(value: unknown): IssueRelation | undefined {
  const record = asRecord(value);
  if (!record) return undefined;
  const id = asNumber(record.id);
  const issueId = asNumber(record.issue_id);
  const issueToId = asNumber(record.issue_to_id);
  const relationType = asString(record.relation_type);
  if (id === undefined || issueId === undefined || issueToId === undefined || !relationType) return undefined;
  return {
    id,
    issue_id: issueId,
    issue_to_id: issueToId,
    relation_type: relationType as IssueRelation['relation_type'],
    delay: record.delay === null || record.delay === undefined ? null : asNumber(record.delay),
  };
}

export function mapIssueSummary(value: unknown, options: { baseUrl: string }): IssueSummary | undefined {
  const record = asRecord(value);
  if (!record) return undefined;
  const id = asNumber(record.id);
  const project = asProjectRef(record.project);
  const tracker = asIdName(record.tracker);
  const status = asStatusRef(record.status);
  if (id === undefined || !project || !tracker || !status) return undefined;
  const priority = asIdName(record.priority);
  const author = asIdName(record.author);
  const assignedTo = optionalName(record.assigned_to);
  const category = optionalName(record.category);
  const fixedVersion = optionalName(record.fixed_version);
  const parent = asRecord(record.parent);
  const parentId = parent ? asNumber(parent.id) : undefined;
  const estimated = asNumber(record.estimated_hours);
  const spent = asNumber(record.spent_hours);
  return {
    id,
    subject: asString(record.subject) ?? '',
    project,
    tracker,
    status,
    ...(priority ? { priority } : {}),
    ...(author ? { author } : {}),
    ...(assignedTo !== undefined ? { assigned_to: assignedTo } : {}),
    ...(category !== undefined ? { category } : {}),
    ...(fixedVersion !== undefined ? { fixed_version: fixedVersion } : {}),
    ...(parentId !== undefined ? { parent: { id: parentId } } : { parent: null }),
    ...(record.start_date === null
      ? { start_date: null }
      : asString(record.start_date)
        ? { start_date: asString(record.start_date) }
        : {}),
    ...(record.due_date === null
      ? { due_date: null }
      : asString(record.due_date)
        ? { due_date: asString(record.due_date) }
        : {}),
    ...(asNumber(record.done_ratio) !== undefined ? { done_ratio: asNumber(record.done_ratio) } : {}),
    ...(record.is_private !== undefined ? { is_private: asBoolean(record.is_private) } : {}),
    ...(estimated !== undefined ? { estimated_hours: estimated } : { estimated_hours: null }),
    ...(spent !== undefined ? { spent_hours: spent } : {}),
    created_on: asString(record.created_on) ?? '',
    updated_on: asString(record.updated_on) ?? '',
    ...(record.closed_on === null
      ? { closed_on: null }
      : asString(record.closed_on)
        ? { closed_on: asString(record.closed_on) }
        : {}),
    url: `${options.baseUrl}/issues/${id}`,
  };
}
