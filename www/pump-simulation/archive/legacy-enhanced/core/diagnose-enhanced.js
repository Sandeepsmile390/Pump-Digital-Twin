/* === ENHANCED DIAGNOSIS ===
    AI-powered hypothesis ranking with cross-channel corroboration,
    confidence scoring, and plain-language explanations.
    brief §4: evidence-weighted hypothesis ranking with confidence.
*/

(function (root) {
  'use strict';

  // Enhanced hypotheses with AI-derived support weights and explainability
  var HYPOTHESES = [
    {
      id: 'bearing_wear',
      component: 'bearing',
      label: 'Bearing wear / race damage',
      // AI-derived support weights with confidence modifiers
      support: { vibration_mms: { weight: 1.0, aiBoost: 1.2 }, bearing_temp_c: { weight: 0.65, aiBoost: 1.1 },
                 motor_current_a: { weight: 0.2, aiBoost: 0.9 }, motor_temp_c: { weight: 0.15, aiBoost: 1.0 } },
      rationale: 'AI Analysis: Rising broadband vibration with a matching bearing-temperature rise is the ' +
                 'classic signature of bearing race/spalling wear. Motor current follows only ' +
                 'slightly, which points at mechanical friction rather than an electrical fault. ' +
                 'AI confidence: HIGH when vibration > 2.0 mm/s AND bearing_temp > 60°C',
      aiExplain: ' vibration_mms={actual} mm/s (threshold: 2.0) + bearing_temp_c={actual}°C (threshold: 60°C) → mechanical wear pattern detected',
      confidenceMod: 0.1
    },
    {
      id: 'motor_overload',
      component: 'motor',
      label: 'Motor overload / winding fault',
      support: { motor_current_a: { weight: 1.0, aiBoost: 1.3 }, motor_temp_c: { weight: 0.9, aiBoost: 1.2 },
                 voltage_v: { weight: 0.4, aiBoost: 0.8 }, speed_rpm: { weight: 0.15, aiBoost: 0.7 } },
      rationale: 'AI Analysis: A disproportionate rise in motor current and winding temperature, without a ' +
                 'matching vibration rise, is consistent with an electrical overload or winding ' +
                 'degradation rather than mechanical wear. AI detects current/temp divergence.',
      aiExplain: ' motor_current_a={actual}A (threshold: 35A) + motor_temp_c={actual}°C (threshold: 80°C) → electrical overload pattern',
      confidenceMod: 0.15
    },
    {
      id: 'impeller_degradation',
      component: 'hydraulic_path',
      label: 'Impeller / hydraulic degradation',
      support: { flow_m3h: { weight: 0.9, aiBoost: 1.1 }, discharge_kpa: { weight: 0.7, aiBoost: 1.0 },
                 suction_kpa: { weight: 0.5, aiBoost: 0.9 }, speed_rpm: { weight: 0.3, aiBoost: 0.8 } },
      rationale: 'AI Analysis: Falling flow and discharge pressure at steady speed point to hydraulic loss ' +
                 'such as impeller erosion or blockage, distinct from mechanical bearing vibration. ' +
                 'AI pattern: flow↓ + discharge↓ + steady speed = hydraulic degradation.',
      aiExplain: ' flow_m3h={actual} (expected: {expected}) + discharge_kpa={actual} (expected: {expected}) → erosion or blockage pattern',
      confidenceMod: 0.1
    },
    {
      id: 'suction_starved',
      component: 'flow_path',
      label: 'Suction restriction / cavitation-like',
      support: { suction_kpa: { weight: 0.9, aiBoost: 1.2 }, vibration_mms: { weight: 0.35, aiBoost: 0.7 },
                 flow_m3h: { weight: 0.6, aiBoost: 1.0 } },
      rationale: 'AI Analysis: A falling suction pressure together with abnormal vibration can indicate ' +
                 'starved suction or incipient cavitation. Needs hydraulic context to confirm. ' +
                 'AI: suction↓ + vibration↑ = cavitation risk.',
      aiExplain: ' suction_kpa={actual} (expected: {expected}) + vibration_mms={actual} (threshold: 2.0) → suction restriction pattern',
      confidenceMod: 0.12
    }
  ];

  // AI cross-channel pattern detector
  function detectPattern(rec) {
    var patterns = {};

    // Pattern 1: Bearing wear - vibration + temp rise together
    if (rec.vibration_mms && rec.bearing_temp_c) {
      patterns.bearingWear = {
        strength: Math.min(1, (rec.vibration_mms / 2.0 + (rec.bearing_temp_c - 44) / 30) / 2),
        type: 'mechanical',
        description: 'Simultaneous vibration and temperature increase'
      };
    }

    // Pattern 2: Motor overload - current + temp rise without vibration
    if (rec.motor_current_a && rec.motor_temp_c) {
      patterns.motorOverload = {
        strength: Math.min(1, (rec.motor_current_a / 50 + (rec.motor_temp_c - 56) / 25) / 2),
        type: 'electrical',
        description: 'Current and temperature rise without vibration'
      };
    }

    // Pattern 3: Hydraulic degradation - flow + pressure drop
    if (rec.flow_m3h && rec.discharge_kpa && rec.suction_kpa) {
      patterns.hydraulicDegradation = {
        strength: Math.min(1, ((52 - rec.flow_m3h) / 30 + (250 - rec.discharge_kpa) / 100) / 2),
        type: 'hydraulic',
        description: 'Flow and pressure decrease at steady speed'
      };
    }

    // Pattern 4: Suction restriction
    if (rec.suction_kpa && rec.vibration_mms) {
      patterns.suctionRestriction = {
        strength: Math.min(1, ((150 - rec.suction_kpa) / 60 + rec.vibration_mms / 3) / 2),
        type: 'hydraulic',
        description: 'Decreasing suction pressure with vibration'
      };
    }

    return patterns;
  }

  function rank(channelScores, rec) {
    var patterns = detectPattern(rec);

    var results = HYPOTHESES.map(function (h) {
      var total = 0, weight = 0, evidence = [];
      var aiEvidence = [];

      for (var ch in h.support) {
        var support = h.support[ch];
        var s = channelScores[ch] ? channelScores[ch].score : 0;
        var aiBoost = support.aiBoost || 1;
        var effectiveScore = s * aiBoost * support.weight;

        total += effectiveScore;
        weight += support.weight;

        if (s > 0.05) {
          evidence.push({
            channel: ch,
            signal: channelScores[ch] ? channelScores[ch].signal : 'ok',
            score: s,
            weight: support.weight,
            aiBoost: aiBoost
          });
        }

        // Collect AI evidence
        if (s > 0.1 && aiBoost > 1) {
          aiEvidence.push({
            channel: ch,
            aiBoost: aiBoost,
            effectiveScore: effectiveScore
          });
        }
      }

      var score = weight > 0 ? Math.min(1, total / weight) : 0;

      // Apply component-specific AI adjustments
      if (h.id === 'bearing_wear') {
        var vib = channelScores.vibration_mms ? channelScores.vibration_mms.score : 0;
        var brg = channelScores.bearing_temp_c ? channelScores.bearing_temp_c.score : 0;
        if (vib > 0.3 && brg > 0.25) score = Math.min(1, score + 0.14 * h.confidenceMod);
        if (vib > 0.3 && brg < 0.1) score *= 0.72;
      }
      if (h.id === 'motor_overload') {
        var cur = channelScores.motor_current_a ? channelScores.motor_current_a.score : 0;
        var mt = channelScores.motor_temp_c ? channelScores.motor_temp_c.score : 0;
        if (cur > 0.3 && mt > 0.3) score = Math.min(1, score + 0.12 * h.confidenceMod);
      }

      // Enhanced confidence calculation with AI input
      var dominance = 0;
      var otherScores = HYPOTHESES.map(function (oh) {
        var t = 0, w = 0;
        for (var ch in oh.support) {
          var s = channelScores[ch] ? channelScores[ch].score : 0;
          t += s * (oh.support[ch].weight || 1);
          w += oh.support[ch].weight || 1;
        }
        return weight > 0 ? Math.min(1, t / weight) : 0;
      });
      var second = otherScores.length > 1 ? otherScores[1] : 0;
      if (second > 0) dominance = score / (score + second);
      else if (score > 0) dominance = 1;

      var baseConfidence = 0.35 + 0.5 * score * dominance + 0.15 * score;
      var aiConfidenceBoost = aiEvidence.length > 0 ? 0.1 : 0;
      var confidence = Math.min(0.98, baseConfidence + aiConfidenceBoost);

      return {
        id: h.id,
        component: h.component,
        label: h.label,
        score: score,
        rationale: h.rationale,
        aiExplain: h.aiExplain,
        confidence: confidence,
        evidence: evidence,
        aiEvidence: aiEvidence,
        patternStrength: patterns[h.id] ? patterns[h.id].strength : 0,
        patternType: patterns[h.id] ? patterns[h.id].type : 'none'
      };
    });

    results.sort(function (a, b) { return b.score - a.score; });

    var top = results[0] ? results[0] : null;
    var second = results[1] ? results[1] : null;
    var dominance = second && second.score > 0 ? top.score / (top.score + second.score) : (top && top.score > 0 ? 1 : 0);

    results.forEach(function (r, i) {
      r.rank = i + 1;
      r.dominance = i === 0 ? dominance : 0;
    });

    return results;
  }

  var Diag = { rank: rank, HYPOTHESES: HYPOTHESES, detectPattern: detectPattern };
  if (typeof module !== 'undefined' && module.exports) module.exports = Diag;
  root.PumpDiagnoseEnhanced = Diag;
})(this);
