(function (root) {
  'use strict';

  const ASSIGNMENT_PATH_RE = /^\/courses\/(\d+)\/assignments\/(\d+)(?:[/?#]|$)/i;
  const MODULE_ITEM_PATH_RE = /^\/courses\/(\d+)\/modules\/items\/(\d+)(?:[/?#]|$)/i;
  const QUIZ_PATH_RE = /^\/courses\/(\d+)\/quizzes\/(\d+)(?:[/?#]|$)/i;
  const DISCUSSION_PATH_RE = /^\/courses\/(\d+)\/discussion_topics\/(\d+)(?:[/?#]|$)/i;
  const SUPPORTED_PAGE_RE = /^\/courses\/(\d+)(?:\/(?:modules|assignments)(?:[/?#]|$)|\/?$)/i;

  /**
   * Check whether the current page is a Canvas course modules/assignments/home page.
   */
  function isSupportedCanvasPage(doc, loc) {
    if (!doc || !loc) return false;
    if (!SUPPORTED_PAGE_RE.test(loc.pathname || '')) return false;

    const body = doc.body;
    if (body && body.classList && body.classList.contains('ic-app')) {
      return true;
    }
    return Boolean(
      doc.querySelector &&
        doc.querySelector('#application.ic-app, .ic-Layout-wrapper, .context_module, #assignments')
    );
  }

  /**
   * Parse a Canvas URL into { origin, courseId, kind, id, url }.
   * Returns null if the URL does not point to a supported Canvas item.
   */
  function parseCanvasTargetUrl(rawUrl, baseOrigin) {
    if (!rawUrl) return null;
    let parsed;
    try {
      parsed = new URL(rawUrl, baseOrigin || 'https://canvas.invalid');
    } catch {
      return null;
    }

    const path = parsed.pathname;
    let match;

    if ((match = path.match(ASSIGNMENT_PATH_RE))) {
      return {
        origin: parsed.origin,
        courseId: match[1],
        kind: 'assignment',
        id: match[2],
        url: `${parsed.origin}/courses/${match[1]}/assignments/${match[2]}`
      };
    }
    if ((match = path.match(MODULE_ITEM_PATH_RE))) {
      return {
        origin: parsed.origin,
        courseId: match[1],
        kind: 'module_item',
        id: match[2],
        url: `${parsed.origin}/courses/${match[1]}/modules/items/${match[2]}`
      };
    }
    if ((match = path.match(QUIZ_PATH_RE))) {
      return {
        origin: parsed.origin,
        courseId: match[1],
        kind: 'quiz',
        id: match[2],
        url: `${parsed.origin}/courses/${match[1]}/quizzes/${match[2]}`
      };
    }
    if ((match = path.match(DISCUSSION_PATH_RE))) {
      return {
        origin: parsed.origin,
        courseId: match[1],
        kind: 'discussion',
        id: match[2],
        url: `${parsed.origin}/courses/${match[1]}/discussion_topics/${match[2]}`
      };
    }

    return null;
  }

  function extractModuleId(element) {
    if (!element || typeof element.closest !== 'function') return null;
    const mod = element.closest('.context_module, [data-module-id]');
    if (!mod) return null;
    const dataId = typeof mod.getAttribute === 'function' ? mod.getAttribute('data-module-id') : null;
    if (dataId && /^\d+$/.test(dataId)) return dataId;
    const idMatch = typeof mod.id === 'string' ? mod.id.match(/context_module_(\d+)/) : null;
    return idMatch ? idMatch[1] : null;
  }

  /**
   * Find the Canvas assignment/item link associated with a hovered DOM element.
   */
  function findAssignmentTarget(element, baseOrigin) {
    if (!element || typeof element.closest !== 'function') return null;

    const directAnchor = element.closest('a[href]');
    if (directAnchor) {
      const parsed = parseCanvasTargetUrl(directAnchor.getAttribute('href'), baseOrigin);
      if (parsed) {
        return { ...parsed, moduleId: extractModuleId(directAnchor), anchor: directAnchor };
      }
    }

    const row = element.closest('.ig-row, .assignment, tr.student_assignment, .context_module_item');
    if (row && typeof row.querySelectorAll === 'function') {
      const anchors = row.querySelectorAll('a[href]');
      for (const anchor of anchors) {
        const parsed = parseCanvasTargetUrl(anchor.getAttribute('href'), baseOrigin);
        if (parsed) {
          return { ...parsed, moduleId: extractModuleId(anchor), anchor };
        }
      }
    }

    return null;
  }

  /**
   * Parse Canvas JSON responses, stripping any anti-CSRF `while(1);` prefix.
   */
  function parseCanvasJson(text) {
    const cleaned = String(text || '').replace(/^\s*while\s*\(\s*1\s*\)\s*;\s*/, '');
    return JSON.parse(cleaned);
  }

  async function fetchJson(url, fetchFn) {
    const res = await fetchFn(url, {
      credentials: 'same-origin',
      headers: { Accept: 'application/json' }
    });
    if (!res.ok) {
      const err = new Error(`Canvas API error (${res.status})`);
      err.status = res.status;
      throw err;
    }
    const text = await res.text();
    return parseCanvasJson(text);
  }

  function normalizeAssignment(data, submission, fallbackUrl) {
    const sub = submission || data.submission || null;
    return {
      name: data.name || data.title || 'Untitled Assignment',
      dueAt: data.due_at || null,
      pointsPossible: data.points_possible ?? null,
      score: sub && sub.score !== undefined ? sub.score : null,
      grade: sub && sub.grade !== undefined ? sub.grade : null,
      workflowState: sub ? sub.workflow_state || null : null,
      excused: Boolean(sub && sub.excused),
      missing: Boolean(sub && sub.missing),
      late: Boolean(sub && sub.late),
      url: data.html_url || fallbackUrl
    };
  }

  async function fetchAssignmentById(origin, courseId, assignmentId, fetchFn) {
    const baseUrl = `${origin}/api/v1/courses/${courseId}/assignments/${assignmentId}`;
    const data = await fetchJson(`${baseUrl}?include[]=submission`, fetchFn);
    let submission = data.submission || null;

    if (!submission) {
      try {
        submission = await fetchJson(`${baseUrl}/submissions/self`, fetchFn);
      } catch {
        // Ignore if self submission is unavailable (e.g. instructor view)
      }
    }

    return normalizeAssignment(
      data,
      submission,
      `${origin}/courses/${courseId}/assignments/${assignmentId}`
    );
  }

  async function resolveModuleItem(target, fetchFn) {
    const { origin, courseId, id, moduleId } = target;
    let item = null;

    if (moduleId) {
      try {
        item = await fetchJson(
          `${origin}/api/v1/courses/${courseId}/modules/${moduleId}/items/${id}`,
          fetchFn
        );
      } catch {
        // Fall through to modules list lookup
      }
    }

    if (!item) {
      const modules = await fetchJson(
        `${origin}/api/v1/courses/${courseId}/modules?include[]=items&per_page=100`,
        fetchFn
      );
      if (Array.isArray(modules)) {
        for (const mod of modules) {
          if (Array.isArray(mod.items)) {
            const found = mod.items.find((it) => String(it.id) === String(id));
            if (found) {
              item = found;
              break;
            }
          }
        }
      }
    }

    if (!item) {
      throw new Error('Could not find this module item in Canvas.');
    }

    const type = (item.type || '').toLowerCase();
    if (type === 'assignment' && item.content_id) {
      return { origin, courseId, kind: 'assignment', id: String(item.content_id), url: item.html_url || target.url };
    }
    if (type === 'quiz' && item.content_id) {
      return { origin, courseId, kind: 'quiz', id: String(item.content_id), url: item.html_url || target.url };
    }
    if (type === 'discussion' && item.content_id) {
      return { origin, courseId, kind: 'discussion', id: String(item.content_id), url: item.html_url || target.url };
    }

    if (item.url) {
      const apiMatch = item.url.match(/\/api\/v1\/courses\/(\d+)\/assignments\/(\d+)/i);
      if (apiMatch) {
        return { origin, courseId: apiMatch[1], kind: 'assignment', id: apiMatch[2], url: item.html_url || target.url };
      }
    }

    throw new Error(`This module item (${item.type || 'item'}) is not a graded assignment.`);
  }

  /**
   * Fetch normalized assignment details for a parsed Canvas target.
   */
  async function fetchAssignmentDetails(target, fetchFn) {
    const doFetch = fetchFn || (typeof fetch === 'function' ? fetch.bind(window) : null);
    if (!doFetch) {
      throw new Error('fetch is not available');
    }

    let current = target;

    if (current.kind === 'module_item') {
      current = await resolveModuleItem(current, doFetch);
    }

    if (current.kind === 'assignment') {
      return fetchAssignmentById(current.origin, current.courseId, current.id, doFetch);
    }

    if (current.kind === 'quiz') {
      const quiz = await fetchJson(
        `${current.origin}/api/v1/courses/${current.courseId}/quizzes/${current.id}`,
        doFetch
      );
      if (quiz.assignment_id) {
        return fetchAssignmentById(current.origin, current.courseId, quiz.assignment_id, doFetch);
      }
      return normalizeAssignment(quiz, null, current.url);
    }

    if (current.kind === 'discussion') {
      const topic = await fetchJson(
        `${current.origin}/api/v1/courses/${current.courseId}/discussion_topics/${current.id}`,
        doFetch
      );
      if (topic.assignment_id) {
        return fetchAssignmentById(current.origin, current.courseId, topic.assignment_id, doFetch);
      }
      throw new Error('This discussion is not a graded assignment.');
    }

    throw new Error('Unsupported Canvas item type.');
  }

  function formatDueDate(isoString, locale) {
    if (!isoString) return 'No due date';
    const date = new Date(isoString);
    if (Number.isNaN(date.getTime())) return 'Invalid date';
    return new Intl.DateTimeFormat(locale || undefined, {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
      hour: 'numeric',
      minute: '2-digit'
    }).format(date);
  }

  function formatPoints(pointsPossible) {
    if (pointsPossible === null || pointsPossible === undefined) return '—';
    return `${pointsPossible} pts`;
  }

  function formatGrade(details) {
    if (!details) return '—';
    if (details.excused) return 'Excused';

    if (details.score !== null && details.score !== undefined) {
      if (details.pointsPossible !== null && details.pointsPossible > 0) {
        const pct = Math.round((details.score / details.pointsPossible) * 1000) / 10;
        return `${details.score} / ${details.pointsPossible} (${pct}%)`;
      }
      return `${details.score}`;
    }

    if (details.grade !== null && details.grade !== undefined && details.grade !== '') {
      return String(details.grade);
    }

    if (details.missing) return 'Missing (not graded)';
    if (details.workflowState === 'submitted' || details.workflowState === 'pending_review') {
      return 'Submitted (not graded)';
    }
    return 'Not graded';
  }

  const api = {
    isSupportedCanvasPage,
    parseCanvasTargetUrl,
    findAssignmentTarget,
    parseCanvasJson,
    fetchAssignmentDetails,
    formatDueDate,
    formatPoints,
    formatGrade
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  } else {
    root.CanvasQuickPeek = api;
  }
})(typeof window !== 'undefined' ? window : globalThis);
