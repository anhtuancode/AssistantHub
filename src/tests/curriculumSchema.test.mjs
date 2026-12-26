import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const CURRICULUM_DIR = fileURLToPath(new URL('../../data/curriculum/', import.meta.url));
const INDEX_PATH = path.join(CURRICULUM_DIR, 'index.json');
const FORBIDDEN_HARDCODED_NAMES = ['Quang Thường'];

function loadJson(filePath) {
  return JSON.parse(fs.readFileSync(filePath, 'utf8'));
}

function assertValidHttpsUrl(url, context) {
  assert.equal(typeof url, 'string', `${context}: URL must be a string`);
  const trimmed = url.trim();
  if (!trimmed) return;
  assert.ok(
    trimmed.startsWith('https://'),
    `${context}: URL must start with https:// (got "${trimmed}")`
  );
}

test('index.json khớp 1-1 với tất cả file giáo trình trong data/curriculum/', () => {
  const indexData = loadJson(INDEX_PATH);
  assert.ok(indexData.categories?.ROBOTICS, 'Missing ROBOTICS category');
  assert.ok(indexData.categories?.CODING, 'Missing CODING category');
  assert.ok(indexData.courseAliases && typeof indexData.courseAliases === 'object', 'Missing courseAliases');

  const aliasFiles = new Set();
  for (const [code, meta] of Object.entries(indexData.courseAliases)) {
    assert.equal(meta.code, code, `courseAliases.${code}.code mismatch`);
    assert.ok(meta.file && meta.file.endsWith('.json'), `courseAliases.${code}.file invalid`);
    const fullPath = path.join(CURRICULUM_DIR, meta.file);
    assert.ok(fs.existsSync(fullPath), `Missing curriculum file for ${code}: ${meta.file}`);
    aliasFiles.add(meta.file);
  }

  const diskFiles = fs.readdirSync(CURRICULUM_DIR).filter(f => f.endsWith('.json') && f !== 'index.json');
  for (const file of diskFiles) {
    assert.ok(aliasFiles.has(file), `Orphaned curriculum file not registered in index.json: ${file}`);
  }
  assert.equal(diskFiles.length, 28, 'Expected 28 MindX curriculum files');
});

test('Tất cả 28 file giáo trình đều có đủ 14 buổi, schema hợp lệ, URL https:// và không hardcode tên GV', () => {
  const indexData = loadJson(INDEX_PATH);

  for (const [code, meta] of Object.entries(indexData.courseAliases)) {
    const filePath = path.join(CURRICULUM_DIR, meta.file);
    const raw = fs.readFileSync(filePath, 'utf8');

    for (const forbidden of FORBIDDEN_HARDCODED_NAMES) {
      assert.ok(!raw.includes(forbidden), `${meta.file} must not hardcode teacher name "${forbidden}"`);
    }

    const course = JSON.parse(raw);
    assert.equal(course.courseCode, code, `${meta.file}: courseCode mismatch`);
    assert.ok(course.courseName && course.courseName.trim().length > 0, `${meta.file}: missing courseName`);
    assert.equal(course.category, meta.category, `${meta.file}: category mismatch with index.json`);

    if (course.studentBookUrl) {
      assertValidHttpsUrl(course.studentBookUrl, `${code}.studentBookUrl`);
    }

    const sessions = Array.isArray(course.sessions)
      ? course.sessions
      : Object.values(course.sessions || {});
    assert.equal(sessions.length, 14, `${code} must have exactly 14 sessions`);

    const seenNumbers = new Set();
    for (const s of sessions) {
      const n = Number(s.sessionNumber);
      assert.ok(Number.isInteger(n) && n >= 1 && n <= 14, `${code}: invalid sessionNumber ${s.sessionNumber}`);
      assert.ok(!seenNumbers.has(n), `${code}: duplicate sessionNumber ${n}`);
      seenNumbers.add(n);

      assert.ok(typeof s.title === 'string' && s.title.trim().length > 0, `${code} S${n}: missing title`);
      assert.ok(typeof s.summary === 'string' && s.summary.trim().length > 0, `${code} S${n}: missing summary`);
      assert.ok(Array.isArray(s.objectives), `${code} S${n}: objectives must be an array`);
      for (const obj of s.objectives) {
        assert.ok(typeof obj === 'string' && obj.trim().length > 0, `${code} S${n}: objectives contains empty item`);
      }

      if (s.slideUrl) assertValidHttpsUrl(s.slideUrl, `${code} S${n}.slideUrl`);
      if (s.reviewDocUrl) assertValidHttpsUrl(s.reviewDocUrl, `${code} S${n}.reviewDocUrl`);
      if (s.buildUrl) assertValidHttpsUrl(s.buildUrl, `${code} S${n}.buildUrl`);

      if (s.builds !== undefined) {
        assert.ok(Array.isArray(s.builds), `${code} S${n}.builds must be an array`);
        for (const [idx, b] of s.builds.entries()) {
          assert.ok(b && typeof b.label === 'string' && b.label.trim().length > 0, `${code} S${n}.builds[${idx}] missing label`);
          assertValidHttpsUrl(b.url, `${code} S${n}.builds[${idx}].url`);
        }
      }

      if (s.extraLinks !== undefined) {
        assert.ok(Array.isArray(s.extraLinks), `${code} S${n}.extraLinks must be an array`);
        for (const [idx, link] of s.extraLinks.entries()) {
          assert.ok(link && typeof link.label === 'string' && link.label.trim().length > 0, `${code} S${n}.extraLinks[${idx}] missing label`);
          assertValidHttpsUrl(link.url, `${code} S${n}.extraLinks[${idx}].url`);
        }
      }

      if (s.parentQuestions !== undefined) {
        assert.ok(Array.isArray(s.parentQuestions), `${code} S${n}.parentQuestions must be an array`);
        for (const q of s.parentQuestions) {
          assert.ok(typeof q === 'string' && q.trim().length > 0, `${code} S${n}.parentQuestions contains empty item`);
        }
      }
    }
  }
});
