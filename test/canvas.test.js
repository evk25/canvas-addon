'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const CQP = require('../src/canvas.js');

test('parseCanvasTargetUrl parses assignment, module_item, quiz, and discussion URLs', () => {
  const origin = 'https://canvas.example.edu';

  assert.deepEqual(CQP.parseCanvasTargetUrl('/courses/101/assignments/555', origin), {
    origin,
    courseId: '101',
    kind: 'assignment',
    id: '555',
    url: `${origin}/courses/101/assignments/555`
  });

  assert.deepEqual(CQP.parseCanvasTargetUrl(`${origin}/courses/101/modules/items/777?wrap=1`, origin), {
    origin,
    courseId: '101',
    kind: 'module_item',
    id: '777',
    url: `${origin}/courses/101/modules/items/777`
  });

  assert.deepEqual(CQP.parseCanvasTargetUrl('/courses/101/quizzes/33', origin), {
    origin,
    courseId: '101',
    kind: 'quiz',
    id: '33',
    url: `${origin}/courses/101/quizzes/33`
  });

  assert.deepEqual(CQP.parseCanvasTargetUrl('/courses/101/discussion_topics/44', origin), {
    origin,
    courseId: '101',
    kind: 'discussion',
    id: '44',
    url: `${origin}/courses/101/discussion_topics/44`
  });

  assert.equal(CQP.parseCanvasTargetUrl('/courses/101/assignments/syllabus', origin), null);
  assert.equal(CQP.parseCanvasTargetUrl('/courses/101/pages/welcome', origin), null);
});

test('parseCanvasJson strips while(1); prefix if present', () => {
  assert.deepEqual(CQP.parseCanvasJson('while(1);{"name":"HW 1"}'), { name: 'HW 1' });
  assert.deepEqual(CQP.parseCanvasJson('{"name":"HW 2"}'), { name: 'HW 2' });
});

test('fetchAssignmentDetails resolves direct assignment with submission', async () => {
  const mockFetch = async (url) => ({
    ok: true,
    status: 200,
    url,
    text: async () => JSON.stringify({
      name: 'Lab 3',
      due_at: '2026-12-10T23:59:00Z',
      points_possible: 50,
      html_url: 'https://canvas.example.edu/courses/10/assignments/20',
      submission: {
        score: 46,
        grade: '46',
        workflow_state: 'graded',
        excused: false,
        missing: false,
        late: false
      }
    })
  });

  const target = CQP.parseCanvasTargetUrl('/courses/10/assignments/20', 'https://canvas.example.edu');
  const details = await CQP.fetchAssignmentDetails(target, mockFetch);

  assert.equal(details.name, 'Lab 3');
  assert.equal(details.dueAt, '2026-12-10T23:59:00Z');
  assert.equal(details.pointsPossible, 50);
  assert.equal(details.score, 46);
  assert.equal(details.workflowState, 'graded');
});

test('fetchAssignmentDetails resolves module_item via module item API when moduleId is present', async () => {
  const mockFetch = async (url) => {
    if (url.includes('/api/v1/courses/10/modules/55/items/99')) {
      return {
        ok: true,
        status: 200,
        text: async () => JSON.stringify({
          id: 99,
          type: 'Assignment',
          content_id: 88,
          html_url: 'https://canvas.example.edu/courses/10/modules/items/99'
        })
      };
    }
    if (url.includes('/api/v1/courses/10/assignments/88')) {
      return {
        ok: true,
        status: 200,
        text: async () => JSON.stringify({
          name: 'Midterm Project',
          due_at: null,
          points_possible: 100,
          submission: { score: 95, workflow_state: 'graded' }
        })
      };
    }
    throw new Error(`Unexpected URL: ${url}`);
  };

  const target = {
    ...CQP.parseCanvasTargetUrl('/courses/10/modules/items/99', 'https://canvas.example.edu'),
    moduleId: '55'
  };
  const details = await CQP.fetchAssignmentDetails(target, mockFetch);

  assert.equal(details.name, 'Midterm Project');
  assert.equal(details.pointsPossible, 100);
  assert.equal(details.score, 95);
});

test('fetchAssignmentDetails resolves module_item via modules list fallback when moduleId is missing', async () => {
  const mockFetch = async (url) => {
    if (url.includes('/api/v1/courses/10/modules?include[]=items')) {
      return {
        ok: true,
        status: 200,
        text: async () => JSON.stringify([
          {
            id: 55,
            items: [{ id: 99, type: 'Assignment', content_id: 88 }]
          }
        ])
      };
    }
    return {
      ok: true,
      status: 200,
      text: async () => JSON.stringify({
        name: 'Fallback Assignment',
        due_at: null,
        points_possible: 25,
        submission: { score: 25, workflow_state: 'graded' }
      })
    };
  };

  const target = CQP.parseCanvasTargetUrl('/courses/10/modules/items/99', 'https://canvas.example.edu');
  const details = await CQP.fetchAssignmentDetails(target, mockFetch);

  assert.equal(details.name, 'Fallback Assignment');
  assert.equal(details.pointsPossible, 25);
  assert.equal(details.score, 25);
});

test('formatPoints and formatGrade handle graded, excused, missing, and ungraded states', () => {
  assert.equal(CQP.formatPoints(100), '100 pts');
  assert.equal(CQP.formatPoints(null), '—');

  assert.equal(CQP.formatGrade({ score: 92, pointsPossible: 100 }), '92 / 100 (92%)');
  assert.equal(CQP.formatGrade({ score: 10, pointsPossible: 0 }), '10');
  assert.equal(CQP.formatGrade({ excused: true }), 'Excused');
  assert.equal(CQP.formatGrade({ missing: true }), 'Missing (not graded)');
  assert.equal(CQP.formatGrade({ workflowState: 'submitted' }), 'Submitted (not graded)');
  assert.equal(CQP.formatGrade({ workflowState: 'unsubmitted' }), 'Not graded');
});

test('isSupportedCanvasPage detects Canvas modules/assignments pages', () => {
  const canvasDoc = {
    body: { classList: { contains: (cls) => cls === 'ic-app' } }
  };
  const nonCanvasDoc = {
    body: { classList: { contains: () => false } },
    querySelector: () => null
  };

  assert.equal(CQP.isSupportedCanvasPage(canvasDoc, { pathname: '/courses/123/modules' }), true);
  assert.equal(CQP.isSupportedCanvasPage(canvasDoc, { pathname: '/courses/123/assignments' }), true);
  assert.equal(CQP.isSupportedCanvasPage(canvasDoc, { pathname: '/courses/123/grades' }), false);
  assert.equal(CQP.isSupportedCanvasPage(nonCanvasDoc, { pathname: '/courses/123/modules' }), false);
});
