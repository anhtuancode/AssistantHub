/** Pure scoring and formatting for Checkpoint and Final. */
(function () {
  function createLmsGrading({ stripHtmlToText, toHtmlParagraphs, normalizeName, formatDateShort }) {
    function isStudentWorkSession(_classCode = '', sessionNumber = null) {
      const sNum = Number(sessionNumber);
      return Number.isFinite(sNum) && sNum === 14;
    }

    function isFinalSession(_classCode = '', sessionNumber = null) {
      const sNum = Number(sessionNumber);
      return Number.isFinite(sNum) && sNum === 14;
    }

    function isFinalContentArea(area = null) {
      return String(area?.type || '').toUpperCase() === 'CONTENT';
    }

    function extractFinalSessionBundle(finalSession = null) {
      if (!finalSession || typeof finalSession !== 'object') return null;

      const rawEvals = Array.isArray(finalSession.finalEvaluations) ? finalSession.finalEvaluations : [];
      const finalEvaluationGroups = rawEvals
        .filter(Boolean)
        .map((grp) => {
          const areas = (Array.isArray(grp.commentAreas) ? grp.commentAreas : [])
            .filter(a => a && a.isActive !== false)
            .sort((a, b) => (Number(a.sortOrder) || 0) - (Number(b.sortOrder) || 0))
            .map(a => ({
              ...a,
              courseProcessFinalEvaluationId: grp.id || null,
              courseProcessFinalEvaluationTitle: grp.title || ''
            }));
          return {
            id: grp.id || null,
            title: grp.title || '',
            alwaysShow: Boolean(grp.alwaysShow),
            areas
          };
        })
        .filter(g => g.areas.length > 0);

      const allFinalRateAreas = finalEvaluationGroups.flatMap(g => g.areas);
      const contentAreas = allFinalRateAreas.filter(a => isFinalContentArea(a));

      const demoScoreObj = finalSession.demoScore || null;
      const demoAreas = Array.isArray(demoScoreObj?.commentAreas)
        ? demoScoreObj.commentAreas.filter(a => a && a.isActive !== false)
        : [];
      const primaryDemoArea = demoAreas.find(a => a.type === 'DEMO') || demoAreas[0] || null;

      let demoQuestions = [];
      if (primaryDemoArea) {
        if (Array.isArray(primaryDemoArea.demo) && primaryDemoArea.demo.length > 0) {
          demoQuestions = primaryDemoArea.demo.map((d, idx) => ({
            courseProcessDemoDetailId: d.id || `demo-${idx}`,
            title: String(d.title || `Tiêu chí ${idx + 1}`),
            maxScore: Number(d.maxScore) || 1,
            result: false,
            score: Number(d.maxScore) || 1
          }));
        } else if (primaryDemoArea.demo && Array.isArray(primaryDemoArea.demo.contents) && primaryDemoArea.demo.contents.length > 0) {
          demoQuestions = primaryDemoArea.demo.contents.map((c, idx) => ({
            courseProcessDemoDetailId: c.id || `demo-${idx}`,
            title: String(c.content || c.title || `Tiêu chí ${idx + 1}`),
            maxScore: Number(c.maxScore) || 1,
            result: false,
            score: Number(c.maxScore) || 1
          }));
        }
      }

      const demoConfig = primaryDemoArea
        ? {
            courseProcessDemoId: demoScoreObj?.id || null,
            commentAreaId: primaryDemoArea.id || null,
            areaName: primaryDemoArea.name || 'Demo',
            maxTotalScore: round2(demoQuestions.reduce((acc, q) => acc + (Number(q.maxScore) || 0), 0)) || 5,
            demoQuestions
          }
        : null;

      if (!demoConfig && allFinalRateAreas.length === 0) return null;

      return {
        id: finalSession.id || null,
        demoConfig,
        finalEvaluationGroups,
        allFinalRateAreas,
        contentAreas
      };
    }

    function distributeDemoScore(targetDemoScore, demoQuestions = []) {
      if (!Array.isArray(demoQuestions) || demoQuestions.length === 0) return [];
      const totalMax = round2(demoQuestions.reduce((acc, q) => acc + (Number(q.maxScore) || 0), 0));
      if (totalMax <= 0) return demoQuestions.map(q => ({ ...q, score: 0, result: false }));

      const target = Math.max(0, Math.min(totalMax, round2(Number(targetDemoScore) || 0)));
      const items = demoQuestions.map((q) => {
        const maxS = round2(Number(q.maxScore) || 0);
        const exact = (maxS / totalMax) * target;
        const floored = Math.min(maxS, Math.floor(exact * 4) / 4);
        return {
          courseProcessDemoDetailId: q.courseProcessDemoDetailId || q.id || '',
          title: String(q.title || ''),
          result: false,
          maxScore: maxS,
          score: round2(floored),
          _frac: exact - floored
        };
      });

      let currentSum = round2(items.reduce((acc, it) => acc + it.score, 0));
      let rem = round2(target - currentSum);

      // Phân bổ phần dư theo bước 0.25 (ưu tiên câu có phần lẻ lớn nhất)
      let guard = 0;
      while (rem >= 0.25 && guard < 200) {
        guard++;
        const candidates = items
          .filter(it => round2(it.maxScore - it.score) >= 0.25)
          .sort((a, b) => (b._frac - a._frac) || (b.maxScore - a.maxScore));
        if (candidates.length === 0) break;
        candidates[0].score = round2(candidates[0].score + 0.25);
        candidates[0]._frac -= 0.25;
        rem = round2(rem - 0.25);
      }

      // Nếu còn phần lẻ nhỏ hơn 0.25 (ví dụ nhập 4.35)
      if (rem > 0) {
        for (const it of items) {
          const room = round2(it.maxScore - it.score);
          if (room > 0) {
            const add = Math.min(room, rem);
            it.score = round2(it.score + add);
            rem = round2(rem - add);
            if (rem <= 0) break;
          }
        }
      }

      return items.map(({ _frac, ...rest }) => rest);
    }

    function resolveFinalGradingConfig({
      scoreConfiguration = null,
      configEvaluationRank = null,
      gradingStandard = [],
      sessionNumber = 14
    } = {}) {
      let demoWeight = 0.6;
      let competencyWeight = 0.4;

      const cfgs = Array.isArray(scoreConfiguration?.configurations) ? scoreConfiguration.configurations : [];
      const targetNum = Number(sessionNumber) || 14;
      const matched = cfgs.filter(c => Number(c.sessionIndex) === targetNum || Number(c.sessionIndex) === targetNum - 1);
      if (matched.length > 0) {
        let dw = 0;
        let cw = 0;
        for (const c of matched) {
          const t = String(c.type || c.name || '').toUpperCase();
          const pct = Number(c.percentage);
          if (!Number.isFinite(pct) || pct <= 0) continue;
          const w = pct > 1 ? pct / 100 : pct;
          if (t.includes('DEMO')) dw += w;
          else if (t.includes('COMPETENCY') || t.includes('EVALUATION') || t.includes('RATE') || t.includes('FINAL')) cw += w;
        }
        if (dw > 0 && cw > 0) {
          const sum = dw + cw;
          demoWeight = round2(dw / sum);
          competencyWeight = round2(cw / sum);
        }
      }

      const evaluationRanks = (configEvaluationRank && configEvaluationRank.isCalculate !== false && Array.isArray(configEvaluationRank.evaluationRanks))
        ? configEvaluationRank.evaluationRanks
        : [];

      return {
        demoWeight,
        competencyWeight,
        evaluationRanks,
        gradingStandard: Array.isArray(gradingStandard) ? gradingStandard : []
      };
    }

    function computeFinalScores(finalData = {}, finalBundle = null, finalGradingConfig = null) {
      const templateQuestions = finalBundle?.demoConfig?.demoQuestions || [];
      let demoQuestions = [];
      if (Array.isArray(finalData.demoQuestions) && finalData.demoQuestions.length > 0) {
        demoQuestions = finalData.demoQuestions.map((q) => {
          const maxS = round2(Number(q.maxScore) || 1);
          const s = Math.max(0, Math.min(maxS, round2(Number(q.score) || 0)));
          return {
            courseProcessDemoDetailId: q.courseProcessDemoDetailId || q.id || '',
            title: String(q.title || ''),
            result: false,
            maxScore: maxS,
            score: s
          };
        });
      } else if (templateQuestions.length > 0) {
        const target = Number.isFinite(Number(finalData.demoScore)) ? Number(finalData.demoScore) : 4.5;
        demoQuestions = distributeDemoScore(target, templateQuestions);
      }

      const demoScore = demoQuestions.length > 0
        ? round2(demoQuestions.reduce((acc, q) => acc + (Number(q.score) || 0), 0))
        : round2(Number(finalData.demoScore) || 0);

      const rateGrades = (finalData && typeof finalData.rateGrades === 'object' && finalData.rateGrades) ? finalData.rateGrades : {};
      const rateAreas = finalBundle?.allFinalRateAreas || [];
      let gradeValues = [];
      if (rateAreas.length > 0) {
        gradeValues = rateAreas
          .map(a => Number(rateGrades[a.id]))
          .filter(v => Number.isFinite(v) && v >= 0 && v <= 5);
      } else {
        gradeValues = Object.values(rateGrades)
          .map(v => Number(v))
          .filter(v => Number.isFinite(v) && v >= 0 && v <= 5);
      }

      const competencyScore = gradeValues.length > 0
        ? round2(gradeValues.reduce((a, b) => a + b, 0) / gradeValues.length)
        : round2(Number(finalData.competencyScore ?? 4));

      const demoWeight = Number.isFinite(Number(finalGradingConfig?.demoWeight)) ? Number(finalGradingConfig.demoWeight) : 0.6;
      const competencyWeight = Number.isFinite(Number(finalGradingConfig?.competencyWeight)) ? Number(finalGradingConfig.competencyWeight) : 0.4;
      const totalScore = round2(demoScore * demoWeight + competencyScore * competencyWeight);
      const rank = computeCheckpointRank(totalScore, finalGradingConfig);

      return {
        demoQuestions,
        demoScore,
        competencyScore,
        totalScore,
        rank
      };
    }

    function buildDemoAreaHtml(demoAreaName = 'Demo', demoScore = 0, demoQuestions = []) {
      const liHtml = (Array.isArray(demoQuestions) ? demoQuestions : [])
        .map(q => `<li>${escapeHtmlText(q.title)}: ${Number(q.score) || 0} điểm</li>`)
        .join('');
      return `<div>\n                <p>\n                  <strong>${escapeHtmlText(demoAreaName)}:</strong>\n                  <strong style='color: rgb(226, 80, 65)'> ${demoScore} điểm</strong>\n                </p>\n                <ul>\n                  ${liHtml}\n                </ul>\n            </div>`;
    }

    function buildFinalSummaryHtml({
      demoAreaName = 'Demo',
      demoScore = 0,
      demoQuestions = [],
      competencyScore = 0,
      finalEvaluationGroups = [],
      rateGrades = {},
      areaContents = {},
      fallbackContentText = ''
    }) {
      const demoInnerHtml = buildDemoAreaHtml(demoAreaName, demoScore, demoQuestions);
      const groupsHtml = (Array.isArray(finalEvaluationGroups) ? finalEvaluationGroups : []).map((grp) => {
        const areaListsHtml = (Array.isArray(grp.areas) ? grp.areas : []).map((area) => {
          if (isFinalContentArea(area)) {
            const rawText = String(
              (areaContents && areaContents[area.id] !== undefined ? areaContents[area.id] : fallbackContentText) || ''
            ).trim();
            const contentHtml = toHtmlParagraphs(rawText || '.');
            return `<ul><span style="color:rgb(0, 0, 0)"><li data-list='bullet' class='ql-indent-2'>\n                        <span class='ql-ui'></span>${contentHtml}</li></span></ul>`;
          }
          const grade = Number(rateGrades[area.id]) || 4;
          const sampleText = extractRateSampleContent(area, grade);
          const lines = String(sampleText || '')
            .split(/\r?\n/)
            .map(l => l.replace(/^\s*[-•*]\s*/, '').trim())
            .filter(Boolean);
          if (lines.length === 0) return '';
          const itemsHtml = lines
            .map(line => `<li data-list='bullet' class='ql-indent-2'>\n                        <span class='ql-ui'></span>${escapeHtmlText(line)}</li>`)
            .join('');
          return `<ul><span style="color:rgb(0, 0, 0)">${itemsHtml}</span></ul>`;
        }).filter(Boolean).join('');

        return `<li data-list="bullet" style="list-style-type:circle"><span class="ql-ui"></span><strong style="color:rgb(226, 80, 65)"></strong><strong style="color:rgb(0, 0, 0)">${escapeHtmlText(grp.title)}: </strong>${areaListsHtml}</li>`;
      }).join('');

      return `<div style="list-style-type:circle"><p><strong style="color:rgb(0, 0, 0)">Điểm Demo</strong><span style="color:rgb(0, 0, 0)">: </span><strong style="color:rgb(226, 80, 65)">${demoScore} điểm</strong></p><ul><li data-list="bullet"><span class="ql-ui"></span><span style="color:rgb(0, 0, 0)">${demoInnerHtml}</span></li></ul><p><strong style="color:rgb(0, 0, 0)">Điểm năng lực: </strong><strong style="color:rgb(226, 80, 65)">${competencyScore} điểm</strong></p><ul>${groupsHtml}</ul></div>`;
    }

    function renderStudentLetterHtml(sourceContent = '', macros = []) {
      let html = String(sourceContent || '');
      for (const m of (Array.isArray(macros) ? macros : [])) {
        if (!m || !m.key) continue;
        html = html.split(String(m.key)).join(String(m.value ?? ''));
      }
      return html;
    }

    function extractLetterFieldsFromMacros(macros = []) {
      const map = {};
      for (const m of (Array.isArray(macros) ? macros : [])) {
        if (m && m.key) map[m.key] = String(m.value || '');
      }
      return {
        learnedFromMindx: stripHtmlToText(map['@learnedFromMindx'] || ''),
        suggestionsFromMindx: stripHtmlToText(map['@suggestionsFromMindx'] || ''),
        futureDirection: stripHtmlToText(map['@futureDirection'] || '')
      };
    }

    function isRobogenCourse(...texts) {
      const combined = texts.map(t => String(t || '')).join(' ').toUpperCase();
      return /ROBOGEN/.test(combined) || /(?:^|[^A-Z])ROG(?:\d|[^A-Z]|$)/.test(combined);
    }

    function isCheckpointSession(classCode = '', sessionNumber = null, courseName = '') {
      const upper = String(classCode || '').toUpperCase();
      const sNum = Number(sessionNumber);
      if (!Number.isFinite(sNum)) return false;
      // LEGO Kinder: Checkpoint 5, 9.
      if (/(?:^|[^a-z])(?:lego|kinder|kind[bai]?)(?![a-z])/i.test([classCode, courseName].join(' '))) return sNum === 5 || sNum === 9;
      // ROBOGEN: Checkpoint ở Buổi 5 và Buổi 9 (khác đa số khóa Robotics là Buổi 4, 8)
      if (isRobogenCourse(classCode, courseName)) return sNum === 5 || sNum === 9;
      const isRob = upper.includes('ROB') || /(?:^|[-_])(ROBOGEN|ROG|KINDB|KINDA|KINDI|KIND|PREB|PREA|PREI|ARMB|ARMA|ARMI|SEMIB|SEMIA|SEMII|PRE|ARM|SEMI)(?:\d|[-_]|$)/.test(upper);
      if (isRob) return sNum === 4 || sNum === 8;
      const isC4K = upper.includes('C4K') || /(?:^|[-_])(SB|SA|SI|GB|GA|GI|PTB|PTA|PTI|JSB|JSA|JSI|CSB|CSA|CSI)(?:\d|[-_]|$)/.test(upper);
      if (isC4K) return sNum === 5 || sNum === 9;
      return false;
    }

    function hasScale1to5Rates(area = {}) {
      if (!area || !Array.isArray(area.rates) || area.rates.length === 0) return false;
      const validVals = new Set(
        area.rates
          .map(r => Number(r?.value))
          .filter(v => Number.isFinite(v) && v >= 0 && v <= 5)
      );
      return validVals.size >= 2;
    }

    function isParentSurveyArea(area = {}) {
      const label = `${area.name || ''} ${area.fieldName || ''}`.normalize('NFC').toLowerCase();
      return /phụ huynh|parent|khảo sát|survey/.test(label);
    }

    function isCompetencyRateArea(area = {}) {
      if (!area || area.type !== 'RATE') return false;
      if (isParentSurveyArea(area)) return false;
      return hasScale1to5Rates(area);
    }

    function isGeneralCommentRateArea(area = {}) {
      if (!area || area.type !== 'RATE') return false;
      if (isParentSurveyArea(area)) return false;
      return !hasScale1to5Rates(area);
    }

    function getAreaDisplayName(area = {}) {
      if (area && typeof area.name === 'string' && area.name.trim()) return area.name.trim();
      if (Array.isArray(area?.translations)) {
        const vi = area.translations.find(t => t && /vi/i.test(t.locale || '') && t.value);
        if (vi && vi.value) return String(vi.value).trim();
        const any = area.translations.find(t => t && t.value);
        if (any && any.value) return String(any.value).trim();
      }
      return String(area?.fieldName || '').trim();
    }

    function extractRateSampleContent(area = {}, grade = 4) {
      const g = Math.max(1, Math.min(5, Math.round(Number(grade) || 4)));
      if (Array.isArray(area?.rates)) {
        const matched = area.rates.find(r => Number(r?.value) === g);
        if (matched) {
          const samples = matched.commentSamples;
          if (Array.isArray(samples)) {
            const lines = samples
              .map(s => String(s || '').trim())
              .filter(Boolean)
              .map(s => (/^[-•]\s*/.test(s) ? s : `- ${s}`));
            if (lines.length > 0) return lines.join('\n');
          } else if (typeof samples === 'string' && samples.trim()) {
            const s = samples.trim();
            return /^[-•]\s*/.test(s) ? s : `- ${s}`;
          }
        }
      }
      const label = getAreaDisplayName(area);
      return label ? `- ${label} (Mức ${g}/5)` : `- Mức ${g}/5`;
    }

    function resolveParentSurveyContent(area = {}, existingAreas = [], slotSurveyContentMap = {}) {
      if (!area) return '';
      const areaId = area.id || area.commentAreaId;
      if (areaId && Array.isArray(existingAreas)) {
        const saved = existingAreas.find(a => a && a.commentAreaId === areaId && typeof a.content === 'string' && a.content.trim());
        if (saved) return saved.content;
      }
      if (areaId && slotSurveyContentMap && typeof slotSurveyContentMap[areaId] === 'string' && slotSurveyContentMap[areaId].trim()) {
        return slotSurveyContentMap[areaId];
      }
      if (Array.isArray(area.rates) && area.rates.length > 0) {
        const zeroRate = area.rates.find(r => Number(r?.value) === 0) || area.rates[0];
        const samples = zeroRate?.commentSamples;
        if (Array.isArray(samples)) {
          const lines = samples.map(s => String(s || '').trim()).filter(Boolean);
          if (lines.length > 0) return lines.join('\n');
        } else if (typeof samples === 'string' && samples.trim()) {
          return samples.trim();
        }
      }
      if (typeof area.guideline === 'string' && area.guideline.trim()) {
        return stripHtmlToText(area.guideline) || area.guideline.trim();
      }
      return getAreaDisplayName(area) || 'Khảo sát đánh giá chất lượng dịch vụ';
    }

    function findCheckpointSessionConfig(checkpointSessions = [], sessionNumber = null, slotIndex = null) {
      const list = Array.isArray(checkpointSessions) ? checkpointSessions.filter(Boolean) : [];
      if (list.length === 0) return null;

      const sNum = Number(sessionNumber);
      const zeroIdx = (typeof slotIndex === 'number' && !Number.isNaN(slotIndex)) ? slotIndex : (sNum - 1);
      const sessionNums = list
        .map(cs => Number(cs.session))
        .filter(n => Number.isFinite(n));

      // Phát hiện xem checkpointSessions[].session đang là 0-based (VD: 4, 8 cho C4K hoặc 3, 7 cho ROB) hay 1-based (5, 9 hoặc 4, 8)
      const hasZero = sessionNums.includes(0);
      const looksZeroBasedC4K = (sNum === 5 || sNum === 9) && !sessionNums.includes(5) && !sessionNums.includes(9) && (sessionNums.includes(4) || sessionNums.includes(8));
      const looksZeroBasedRob = (sNum === 4 || sNum === 8) && !sessionNums.includes(4) && !sessionNums.includes(8) && (sessionNums.includes(3) || sessionNums.includes(7));
      const preferZeroBased = hasZero || looksZeroBasedC4K || looksZeroBasedRob;

      if (preferZeroBased) {
        const byZero = list.find(cs => Number(cs.session) === zeroIdx);
        if (byZero) return byZero;
        const byOne = list.find(cs => Number(cs.session) === sNum);
        if (byOne) return byOne;
      } else {
        const byOne = list.find(cs => Number(cs.session) === sNum);
        if (byOne) return byOne;
        const byZero = list.find(cs => Number(cs.session) === zeroIdx);
        if (byZero) return byZero;
      }

      if (list.length === 2) {
        const sorted = [...list].sort((a, b) => (Number(a.session) || 0) - (Number(b.session) || 0));
        return sNum <= 5 ? sorted[0] : sorted[1];
      }
      return list[0] || null;
    }

    function normalizeTemplateQuestionsFromArea(area = null) {
      const rawQs = Array.isArray(area?.checkpoint?.questions) && area.checkpoint.questions.length > 0
        ? area.checkpoint.questions
        : (Array.isArray(area?.checkpointQuestions) ? area.checkpointQuestions : []);
      return rawQs.map((q, idx) => {
        const rawTitle = (typeof q?.question === 'string' && q.question.length > 0)
          ? q.question
          : ((typeof q?.title === 'string' && q.title.length > 0) ? q.title : `${idx + 1}. `);
        const weight = Number(q?.grade) > 0
          ? Number(q.grade)
          : (Number(q?.score) > 0 ? Number(q.score) : 0.5);
        const item = {
          title: rawTitle,
          score: weight,
          result: Boolean(q?.result)
        };
        if (q?.id) item.id = q.id;
        return item;
      });
    }

    function extractCheckpointSessionBundle(cpSession = null, fallbackAreas = []) {
      if (cpSession && typeof cpSession === 'object') {
        const cpAreaRaw = cpSession.checkpointCommentArea || null;
        const checkpointArea = cpAreaRaw
          ? {
              ...cpAreaRaw,
              type: cpAreaRaw.type || 'CHECKPOINT',
              checkpointQuestions: normalizeTemplateQuestionsFromArea(cpAreaRaw)
            }
          : null;

        const otherComments = (Array.isArray(cpSession.otherComments) ? cpSession.otherComments : [])
          .filter(a => a && a.isActive !== false)
          .sort((a, b) => (Number(a.sortOrder) || 0) - (Number(b.sortOrder) || 0));

        const isTaArea = (a = {}) => /trợ\s*giảng|\bta\b|teaching\s*assistant/i.test(getAreaDisplayName(a));
        const generalCommentArea =
          otherComments.find(a => a.type === 'CONTENT' && !isParentSurveyArea(a) && !isTaArea(a)) ||
          otherComments.find(a => a.type === 'CONTENT' && !isParentSurveyArea(a)) ||
          otherComments.find(a => isGeneralCommentRateArea(a)) ||
          null;

        const parentSurveyAreas = otherComments.filter(a =>
          a && a.id !== generalCommentArea?.id && (isParentSurveyArea(a) || a.type === 'RATE')
        );

        const usedOtherIds = new Set([
          generalCommentArea?.id,
          ...parentSurveyAreas.map(a => a.id)
        ].filter(Boolean));
        const extraOtherComments = otherComments.filter(a => a && a.id && !usedOtherIds.has(a.id));

        const evaluationGroups = (Array.isArray(cpSession.evaluations) ? cpSession.evaluations : [])
          .filter(Boolean)
          .map(ev => {
            const groupTitle = String(ev.title || '').trim();
            const areas = (Array.isArray(ev.commentAreas) ? ev.commentAreas : [])
              .filter(a => a && a.isActive !== false)
              .sort((a, b) => (Number(a.sortOrder) || 0) - (Number(b.sortOrder) || 0))
              .map(a => ({
                ...a,
                group: groupTitle,
                evaluationTitle: groupTitle,
                evaluationId: ev.id || null
              }));
            return {
              id: ev.id || null,
              title: groupTitle,
              commentAreas: areas
            };
          })
          .filter(g => g.commentAreas.length > 0);

        const competencyAreas = evaluationGroups.flatMap(g => g.commentAreas);
        const allFlatAreas = [
          ...(checkpointArea ? [checkpointArea] : []),
          ...otherComments,
          ...competencyAreas
        ];

        return {
          source: 'checkpointSessions',
          checkpointArea,
          generalCommentArea,
          parentSurveyAreas,
          extraOtherComments,
          otherComments,
          evaluationGroups,
          competencyAreas,
          allFlatAreas
        };
      }

      // Fallback cho khóa cũ hoặc môi trường mock chỉ có defaultCommentAreas
      const pool = Array.isArray(fallbackAreas) ? fallbackAreas.filter(Boolean) : [];
      const cpAreaRaw = pool.find(a => a.type === 'CHECKPOINT') || null;
      const checkpointArea = cpAreaRaw
        ? {
            ...cpAreaRaw,
            checkpointQuestions: normalizeTemplateQuestionsFromArea(cpAreaRaw)
          }
        : null;
      const competencyAreas = pool.filter(a => isCompetencyRateArea(a));
      const parentSurveyAreas = pool.filter(a => isParentSurveyArea(a));
      const isTaArea = (a = {}) => /trợ\s*giảng|\bta\b|teaching\s*assistant/i.test(getAreaDisplayName(a));
      const generalCommentArea =
        pool.find(a => a.type === 'CONTENT' && !isParentSurveyArea(a) && !isTaArea(a)) ||
        pool.find(a => isGeneralCommentRateArea(a)) ||
        null;

      return {
        source: 'defaultCommentAreas',
        checkpointArea,
        generalCommentArea,
        parentSurveyAreas,
        extraOtherComments: [],
        otherComments: [...parentSurveyAreas, ...(generalCommentArea ? [generalCommentArea] : [])],
        evaluationGroups: [],
        competencyAreas,
        allFlatAreas: pool
      };
    }

    function resolveCheckpointGradingConfig({
      checkpointGradeTrees = [],
      scoreConfiguration = null,
      configEvaluationRank = null,
      gradingStandard = [],
      sessionNumber = null,
      slotIndex = null,
      competencyAreaIds = []
    } = {}) {
      let weights = null;
      const sNum = Number(sessionNumber);
      const zeroIdx = (typeof slotIndex === 'number' && !Number.isNaN(slotIndex)) ? slotIndex : (sNum - 1);
      const compIdSet = new Set((competencyAreaIds || []).filter(Boolean));

      const classifyBucket = (cat = {}) => {
        const scoreParts = Array.isArray(cat.items) ? cat.items.map(it => String(it?.scorePart || '').toLowerCase()).join(' ') : '';
        const text = `${cat.componentType || ''} ${cat.name || ''} ${scoreParts}`.normalize('NFC').toLowerCase();
        if (/practice|thực\s*hành/.test(text)) return 'practice';
        if (/checkpoint|theory|lý\s*thuyết|quiz|trắc\s*nghiệm/.test(text)) return 'checkpoint';
        if (/competency|evaluation|rate|năng\s*lực|kiến\s*thức|kỹ\s*năng|thái\s*độ/.test(text)) return 'competency';
        if (Array.isArray(cat.items) && cat.items.some(it => it?.commentAreaId && compIdSet.has(it.commentAreaId))) {
          return 'competency';
        }
        return null;
      };

      // 1. Ưu tiên checkpointGradeTrees theo đúng slot
      const trees = Array.isArray(checkpointGradeTrees) ? checkpointGradeTrees.filter(Boolean) : [];
      if (trees.length > 0) {
        const slotNums = trees.map(t => Number(t.slot)).filter(n => Number.isFinite(n));
        const hasZero = slotNums.includes(0);
        const looksZeroC4K = (sNum === 5 || sNum === 9) && !slotNums.includes(5) && !slotNums.includes(9) && (slotNums.includes(4) || slotNums.includes(8));
        const looksZeroRob = (sNum === 4 || sNum === 8) && !slotNums.includes(4) && !slotNums.includes(8) && (slotNums.includes(3) || slotNums.includes(7));
        const preferZero = hasZero || looksZeroC4K || looksZeroRob;
        const tree = preferZero
          ? (trees.find(t => Number(t.slot) === zeroIdx) || trees.find(t => Number(t.slot) === sNum))
          : (trees.find(t => Number(t.slot) === sNum) || trees.find(t => Number(t.slot) === zeroIdx));

        if (tree && Array.isArray(tree.categories) && tree.categories.length > 0) {
          const topCats = tree.categories.filter(c => c && !c.parentCategoryId && Number(c.weight) > 0);
          const candidates = topCats.length > 0 ? topCats : tree.categories.filter(c => c && Number(c.weight) > 0);
          const sums = { competency: 0, practice: 0, checkpoint: 0 };
          for (const cat of candidates) {
            const bucket = classifyBucket(cat);
            const w = Number(cat.weight) || 0;
            if (bucket && w > 0) sums[bucket] += w;
          }
          const totalW = sums.competency + sums.practice + sums.checkpoint;
          if (totalW > 0) {
            const normComp = sums.competency / totalW;
            const normPrac = sums.practice / totalW;
            const normQuiz = sums.checkpoint / totalW;
            const nonZeroCount = [normComp, normPrac, normQuiz].filter(v => v > 0).length;
            if (nonZeroCount >= 2) {
              weights = {
                competency: Math.round(normComp * 10000) / 10000,
                practice: Math.round(normPrac * 10000) / 10000,
                checkpoint: Math.round(normQuiz * 10000) / 10000
              };
            }
          }
        }
      }

      // 2. Fallback sang scoreConfiguration.configurations nếu chưa tìm thấy từ tree
      if (!weights && scoreConfiguration && scoreConfiguration.isActive !== false && Array.isArray(scoreConfiguration.configurations)) {
        const cfgs = scoreConfiguration.configurations.filter(c => c && Number(c.percentage) > 0);
        const matchedCfgs = cfgs.filter(c => c.sessionIndex === null || c.sessionIndex === undefined || Number(c.sessionIndex) === zeroIdx || Number(c.sessionIndex) === sNum);
        const pool = matchedCfgs.length > 0 ? matchedCfgs : cfgs;
        const sums = { competency: 0, practice: 0, checkpoint: 0 };
        for (const c of pool) {
          const bucket = classifyBucket({ componentType: c.type, name: c.name });
          if (bucket) sums[bucket] += Number(c.percentage) || 0;
        }
        const totalW = sums.competency + sums.practice + sums.checkpoint;
        const nonZeroCount = [sums.competency, sums.practice, sums.checkpoint].filter(v => v > 0).length;
        if (totalW > 0 && nonZeroCount >= 2) {
          weights = {
            competency: Math.round((sums.competency / totalW) * 10000) / 10000,
            practice: Math.round((sums.practice / totalW) * 10000) / 10000,
            checkpoint: Math.round((sums.checkpoint / totalW) * 10000) / 10000
          };
        }
      }

      const evaluationRanks = (configEvaluationRank && configEvaluationRank.isCalculate !== false && Array.isArray(configEvaluationRank.evaluationRanks) && configEvaluationRank.evaluationRanks.length > 0)
        ? configEvaluationRank.evaluationRanks
            .filter(r => r && r.rank && Number.isFinite(Number(r.minScore)))
            .map(r => ({
              minScore: Number(r.minScore),
              maxScore: (r.maxScore !== null && r.maxScore !== undefined && r.maxScore !== '') ? Number(r.maxScore) : null,
              rank: String(r.rank).trim()
            }))
        : null;

      const normalizedGradingStandard = Array.isArray(gradingStandard) && gradingStandard.length > 0
        ? gradingStandard
            .filter(g => g && g.name && Number.isFinite(Number(g.lowerBound)))
            .map(g => ({ name: String(g.name).trim(), lowerBound: Number(g.lowerBound) }))
        : null;

      return {
        weights: weights || { competency: 0.4, practice: 0.4, checkpoint: 0.2 },
        evaluationRanks,
        gradingStandard: normalizedGradingStandard
      };
    }

    function classifyCompetencyGroup(entry = {}) {
      const explicit = String(entry.group || entry.category || '').normalize('NFC').toUpperCase();
      if (explicit.includes('KIẾN THỨC') || explicit === 'KNOWLEDGE') return 'KIẾN THỨC';
      if (explicit.includes('THÁI ĐỘ') || explicit === 'ATTITUDE') return 'THÁI ĐỘ';
      if (explicit.includes('KỸ NĂNG') || explicit === 'SKILL') return 'KỸ NĂNG';

      const label = `${entry.name || ''} ${entry.fieldName || ''} ${entry.content || ''}`.normalize('NFC').toLowerCase();
      if (/kiến\s*thức|knowledge|lý\s*thuyết|khái\s*niệm|nguyên\s*lý|cú\s*pháp/.test(label)) return 'KIẾN THỨC';
      if (/thái\s*độ|attitude|tập\s*trung|chủ\s*động|ý\s*thức|nề\s*nếp|kỷ\s*luật|tự\s*giác|tinh\s*thần|trách\s*nhiệm/.test(label)) return 'THÁI ĐỘ';
      return 'KỸ NĂNG';
    }

    function getDefaultGradeFromRating(rating = '') {
      const map = {
        'Giỏi': 5,
        'Khá': 4,
        'Trung bình khá': 3,
        'Trung bình': 3,
        'Yếu': 2
      };
      return map[String(rating || '').trim()] || 4;
    }

    function getCheckpointDefaultsFromRating(rating = '') {
      const presets = {
        'Giỏi': { practiceScore: 4.5, correctCount: 9, rateGrade: 5 },
        'Khá': { practiceScore: 4.0, correctCount: 8, rateGrade: 4 },
        'Trung bình khá': { practiceScore: 3.5, correctCount: 7, rateGrade: 3 },
        'Trung bình': { practiceScore: 3.0, correctCount: 6, rateGrade: 3 },
        'Yếu': { practiceScore: 2.0, correctCount: 4, rateGrade: 2 }
      };
      return presets[String(rating || '').trim()] || presets['Khá'];
    }

    function resolveRateGrade(area = {}, cpInput = {}, rating = '') {
      const rateGrades = (cpInput && cpInput.rateGrades && typeof cpInput.rateGrades === 'object')
        ? cpInput.rateGrades
        : {};
      const candidates = [
        area.id !== undefined ? rateGrades[area.id] : undefined,
        area.commentAreaId !== undefined ? rateGrades[area.commentAreaId] : undefined,
        area.fieldName !== undefined ? rateGrades[area.fieldName] : undefined,
        rateGrades._default
      ];
      for (const raw of candidates) {
        const g = Number(raw);
        if (raw != null && raw !== "" && Number.isFinite(g) && g >= 0 && g <= 5) {
          return Math.round(g);
        }
      }
      return getDefaultGradeFromRating(rating || cpInput?.rating);
    }

    function getActiveCheckpointAreas(defaultCommentAreas = [], sessionNumber = null, slotIndex = null, slotId = null) {
      const sNum = Number(sessionNumber);
      const allActive = (Array.isArray(defaultCommentAreas) ? defaultCommentAreas : [])
        .filter(a => a && a.isActive !== false);

      const hasZeroBasedSlot = allActive.some(a =>
        Array.isArray(a.slots) && a.slots.some(s => s !== null && s !== '' && Number(s) === 0)
      );
      const zeroIdx = (typeof slotIndex === 'number' && !Number.isNaN(slotIndex)) ? slotIndex : (sNum - 1);

      const matchByTarget = (targetNum) => allActive
        .filter(a => {
          if (!Array.isArray(a.slots) || a.slots.length === 0) {
            return a.type === 'CONTENT' || a.isRequired === true;
          }
          if (slotId && a.slots.includes(slotId)) return true;
          return a.slots.some(s => s !== null && s !== '' && Number(s) === targetNum);
        })
        .sort((a, b) => (Number(a.sortOrder) || 0) - (Number(b.sortOrder) || 0));

      const primaryTarget = hasZeroBasedSlot ? zeroIdx : sNum;
      let matched = matchByTarget(primaryTarget);

      // Fallback: nếu không tìm thấy bất kỳ tiêu chí RATE/CHECKPOINT nào theo primaryTarget, thử chỉ số còn lại (0-based <-> 1-based)
      const hasCpOrRate = matched.some(a => a.type === 'RATE' || a.type === 'CHECKPOINT');
      if (!hasCpOrRate) {
        const altTarget = hasZeroBasedSlot ? sNum : zeroIdx;
        const altMatched = matchByTarget(altTarget);
        if (altMatched.some(a => a.type === 'RATE' || a.type === 'CHECKPOINT')) {
          matched = altMatched;
        }
      }
      return matched;
    }

    function buildDefaultCheckpointQuestions(existingQuestions = [], correctCount = null, area = null) {
      const templateQuestions = Array.isArray(area?.checkpointQuestions) && area.checkpointQuestions.length > 0
        ? area.checkpointQuestions
        : normalizeTemplateQuestionsFromArea(area);
      const hasTemplate = Array.isArray(templateQuestions) && templateQuestions.length > 0;
      const count = hasTemplate ? templateQuestions.length : (Array.isArray(existingQuestions) && existingQuestions.length > 0 ? existingQuestions.length : 10);
      const targetCorrect = typeof correctCount === 'number' && !Number.isNaN(correctCount)
        ? Math.max(0, Math.min(count, Math.round(correctCount)))
        : null;

      return Array.from({ length: count }, (_, idx) => {
        const existing = Array.isArray(existingQuestions) ? existingQuestions[idx] : null;
        const tpl = hasTemplate ? templateQuestions[idx] : null;
        const rawTitle = (existing && typeof existing.title === 'string' && existing.title.length > 0)
          ? existing.title
          : ((tpl && typeof tpl.title === 'string' && tpl.title.length > 0) ? tpl.title : `${idx + 1}. `);
        const result = targetCorrect !== null
          ? idx < targetCorrect
          : Boolean(existing?.result);
        const qWeight = Number(tpl?.score) > 0
          ? Number(tpl.score)
          : (Number(existing?.score) > 0 ? Number(existing.score) : 0.5);
        const item = {
          title: rawTitle,
          result,
          score: qWeight
        };
        if (existing?.id) item.id = existing.id;
        else if (tpl?.id) item.id = tpl.id;
        return item;
      });
    }

    function mapCheckpointQuestionsPreservingIds(baseQuestions = [], userQuestions = [], fallbackCorrectCount = 8) {
      const base = Array.isArray(baseQuestions) && baseQuestions.length > 0 ? baseQuestions : [];
      const user = Array.isArray(userQuestions) && userQuestions.length > 0 ? userQuestions : [];
      const count = base.length > 0 ? base.length : (user.length > 0 ? user.length : 10);

      const userById = new Map();
      user.forEach((q) => {
        if (q && q.id) userById.set(String(q.id), q);
      });

      return Array.from({ length: count }, (_, idx) => {
        const bq = base[idx] || null;
        const uq = (bq && bq.id && userById.has(String(bq.id)))
          ? userById.get(String(bq.id))
          : (user[idx] || null);
        const isCorrect = uq && typeof uq.result === 'boolean'
          ? Boolean(uq.result)
          : (idx < Math.max(0, Math.min(count, Math.round(Number(fallbackCorrectCount) || 0))));
        const title = (bq && typeof bq.title === 'string' && bq.title.length > 0)
          ? bq.title
          : ((bq && typeof bq.question === 'string' && bq.question.length > 0)
            ? bq.question
            : ((uq && typeof uq.title === 'string' && uq.title.length > 0) ? uq.title : `${idx + 1}. `));
        // MindX LMS luôn giữ nguyên trọng số câu hỏi (VD: 0.5) ngay cả khi result === false
        const qWeight = Number(bq?.score) > 0
          ? Number(bq.score)
          : (Number(bq?.grade) > 0
            ? Number(bq.grade)
            : (Number(uq?.score) > 0 ? Number(uq.score) : 0.5));
        const mapped = {
          title,
          result: isCorrect,
          score: qWeight
        };
        if (bq?.id) mapped.id = bq.id;
        else if (uq?.id) mapped.id = uq.id;
        return mapped;
      });
    }

    function round2(num) {
      return Math.round((Number(num) || 0) * 100) / 100;
    }

    function computeCheckpointRank(totalScore, gradingConfig = null) {
      const s = Number(totalScore) || 0;
      const evalRanks = Array.isArray(gradingConfig?.evaluationRanks) && gradingConfig.evaluationRanks.length > 0
        ? gradingConfig.evaluationRanks
        : null;
      if (evalRanks) {
        const sorted = [...evalRanks].sort((a, b) => Number(b.minScore) - Number(a.minScore));
        for (const r of sorted) {
          const minS = Number(r.minScore);
          const maxS = (r.maxScore !== null && r.maxScore !== undefined) ? Number(r.maxScore) : Infinity;
          if (s >= minS && s <= maxS) return r.rank;
        }
        if (s >= Number(sorted[0].minScore)) return sorted[0].rank;
        return sorted[sorted.length - 1].rank;
      }

      const standards = Array.isArray(gradingConfig?.gradingStandard) && gradingStandardIsValid(gradingConfig.gradingStandard)
        ? gradingConfig.gradingStandard
        : null;
      if (standards) {
        const sorted = [...standards].sort((a, b) => Number(b.lowerBound) - Number(a.lowerBound));
        for (const gs of sorted) {
          if (s >= Number(gs.lowerBound)) return gs.name;
        }
        return sorted[sorted.length - 1].name;
      }

      if (s >= 4.5) return 'S';
      if (s >= 4.2) return 'A';
      if (s >= 3.5) return 'B';
      if (s >= 2.5) return 'C';
      return 'D';
    }

    function gradingStandardIsValid(arr) {
      return Array.isArray(arr) && arr.length > 0 && arr.some(g => g && g.name && Number.isFinite(Number(g.lowerBound)));
    }

    function computeCheckpointScores(checkpointData = {}, activeAreas = [], weights = null, rating = '', gradingConfig = null) {
      const rateGrades = (checkpointData && checkpointData.rateGrades && typeof checkpointData.rateGrades === 'object')
        ? checkpointData.rateGrades
        : {};
      const rateAreas = (Array.isArray(activeAreas) ? activeAreas : [])
        .filter(a => isCompetencyRateArea(a));

      let rateSum = 0;
      let rateCount = 0;
      if (rateAreas.length > 0) {
        for (const area of rateAreas) {
          const g = resolveRateGrade(area, checkpointData, rating);
          if (Number.isFinite(g) && g >= 0 && g <= 5) {
            rateSum += g;
            rateCount++;
          }
        }
      } else {
        for (const [k, val] of Object.entries(rateGrades)) {
          if (k === '_default' && Object.keys(rateGrades).length > 1) continue;
          const g = Number(val);
          if (Number.isFinite(g) && g >= 0 && g <= 5) {
            rateSum += g;
            rateCount++;
          }
        }
      }

      const fallbackGrade = getDefaultGradeFromRating(rating || checkpointData.rating);
      const competencyScore = rateCount > 0
        ? round2(rateSum / rateCount)
        : round2(checkpointData.competencyScore ?? fallbackGrade);
      const practiceScore = Math.max(0, Math.min(5, round2(checkpointData.practiceScore ?? 0)));

      const questions = Array.isArray(checkpointData.checkpointQuestions) ? checkpointData.checkpointQuestions : [];
      const computedQuiz = questions.length > 0
        ? round2(questions.reduce((acc, q) => acc + (q && q.result ? (Number(q.score) > 0 ? Number(q.score) : 0.5) : 0), 0))
        : round2(checkpointData.checkpointScore ?? 0);
      const checkpointScore = checkpointData.checkpointScore !== undefined && checkpointData.checkpointScore !== null && questions.length === 0
        ? Math.max(0, Math.min(5, round2(checkpointData.checkpointScore)))
        : Math.max(0, Math.min(5, computedQuiz));

      const effectiveWeights = weights || gradingConfig?.weights || null;
      const wComp = Number(effectiveWeights?.competency ?? 0.4);
      const wPrac = Number(effectiveWeights?.practice ?? 0.4);
      const wQuiz = Number(effectiveWeights?.checkpoint ?? 0.2);
      const totalScore = Math.round((competencyScore * wComp + practiceScore * wPrac + checkpointScore * wQuiz) * 100) / 100;
      const rank = computeCheckpointRank(totalScore, gradingConfig);

      return { competencyScore, practiceScore, checkpointScore, totalScore, rank };
    }

    function escapeHtmlText(str = '') {
      return String(str || '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;');
    }

    function buildCheckpointSummaryHtml({
      checkpointScore = 0,
      practiceScore = 0,
      competencyScore = 0,
      checkpointQuestions = [],
      selectedCompetencyAreas = null,
      rateEntries = []
    } = {}) {
      const qLines = (Array.isArray(checkpointQuestions) ? checkpointQuestions : []).map((q, idx) => {
        const rawTitle = String(q?.title || `${idx + 1}.`).trim();
        const safeTitle = escapeHtmlText(rawTitle.replace(/:\s*$/, ''));
        const pts = q && q.result ? (Number(q.score) > 0 ? Number(q.score) : 0.5) : 0;
        return `<li data-list="bullet"><span class="ql-ui"></span><span style="color:rgb(0, 0, 0)">${safeTitle} : ${pts} điểm</span></li>`;
      }).join('');

      const areasList = Array.isArray(selectedCompetencyAreas) && selectedCompetencyAreas.length > 0
        ? selectedCompetencyAreas
        : (Array.isArray(rateEntries) ? rateEntries : []);

      const groupOrder = [];
      const groupedMap = new Map();

      areasList.forEach((entry) => {
        if (!entry) return;
        const rawGroup = String(entry.group || entry.evaluationTitle || '').trim();
        const groupName = rawGroup || classifyCompetencyGroup(entry);
        if (!groupedMap.has(groupName)) {
          groupedMap.set(groupName, []);
          groupOrder.push(groupName);
        }
        const descText = stripHtmlToText(entry.content || '') || `Mức ${entry.grade}/5`;
        const lines = descText
          .split(/\r?\n/)
          .map(line => line.replace(/^[-•]\s*/, '').trim())
          .filter(Boolean);
        if (lines.length > 0) {
          const areaBullets = lines
            .map(line => `<li data-list="bullet" class="ql-indent-2"><span class="ql-ui"></span>${escapeHtmlText(line)}</li>`)
            .join('');
          groupedMap.get(groupName).push(`<ul><span style="color:rgb(0, 0, 0)">${areaBullets}</span></ul>`);
        }
      });

      const groupItemsHtml = groupOrder
        .filter(g => (groupedMap.get(g) || []).length > 0)
        .map(groupKey => {
          const innerLists = groupedMap.get(groupKey).join('');
          return `<li data-list="bullet" style="list-style-type:circle"><span class="ql-ui"></span><strong style="color:rgb(226, 80, 65)"></strong><strong style="color:rgb(0, 0, 0)">${escapeHtmlText(groupKey)}: </strong>${innerLists}</li>`;
        })
        .join('');

      return [
        '<div style="list-style-type:circle">',
        `<p><strong style="color:rgb(0, 0, 0)">Điểm lý thuyết</strong><span style="color:rgb(0, 0, 0)">: </span><strong style="color:rgb(226, 80, 65)">${checkpointScore} điểm</strong></p>`,
        qLines ? `<ul>${qLines}</ul>` : '',
        `<p><strong style="color:rgb(0, 0, 0)">Điểm thực hành</strong><span style="color:rgb(0, 0, 0)">: </span><strong style="color:rgb(226, 80, 65)">${practiceScore} điểm</strong></p>`,
        `<p><strong style="color:rgb(0, 0, 0)">Điểm năng lực: </strong><strong style="color:rgb(226, 80, 65)">${competencyScore} điểm</strong></p>`,
        groupItemsHtml ? `<ul>${groupItemsHtml}</ul>` : '',
        '</div>'
      ].filter(Boolean).join('');
    }

    return {
      isStudentWorkSession,
      isFinalSession,
      isFinalContentArea,
      extractFinalSessionBundle,
      distributeDemoScore,
      resolveFinalGradingConfig,
      computeFinalScores,
      buildDemoAreaHtml,
      buildFinalSummaryHtml,
      renderStudentLetterHtml,
      extractLetterFieldsFromMacros,
      isCheckpointSession,
      isParentSurveyArea,
      isCompetencyRateArea,
      isGeneralCommentRateArea,
      getAreaDisplayName,
      extractRateSampleContent,
      resolveParentSurveyContent,
      findCheckpointSessionConfig,
      normalizeTemplateQuestionsFromArea,
      extractCheckpointSessionBundle,
      resolveCheckpointGradingConfig,
      getCheckpointDefaultsFromRating,
      resolveRateGrade,
      getActiveCheckpointAreas,
      buildDefaultCheckpointQuestions,
      mapCheckpointQuestionsPreservingIds,
      computeCheckpointScores,
      buildCheckpointSummaryHtml
    };
  }
  globalThis.createLmsGrading = createLmsGrading;
  if (typeof module !== 'undefined' && module.exports) module.exports = createLmsGrading;
})();
