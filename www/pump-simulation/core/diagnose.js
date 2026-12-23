/* Differential diagnosis: evidence-weighted hypothesis ranking with
   corroborating vs contradicting cues and actionable inspection checks. */
(function (root) {
  'use strict';

  var HYPOTHESES = [
    {
      id: 'bearing_wear', component: 'bearing', label: 'Bearing wear / race damage',
      support: { vibration_mms: 1.0, bearing_temp_c: 0.72, motor_current_a: 0.2, motor_temp_c: 0.15 },
      rationale: 'Rising broadband vibration with a matching bearing-temperature rise is the ' +
                 'classic signature of bearing race/spalling wear. Motor current follows only ' +
                 'slightly, pointing at mechanical friction rather than an electrical fault.',
      checks: [
        'Verify bearing housing vibration spectrum (envelope / BPFO/BPFI peaks).',
        'Inspect lubrication level, grease condition, and shaft alignment.',
        'Schedule bearing temperature trend check under steady load.'
      ]
    },
    {
      id: 'motor_overload', component: 'motor', label: 'Motor overload / winding fault',
      support: { motor_current_a: 1.0, motor_temp_c: 0.95, voltage_v: 0.35, speed_rpm: 0.15 },
      rationale: 'A disproportionate rise in motor current and winding temperature, without a ' +
                 'matching vibration rise, is consistent with an electrical overload or winding ' +
                 'degradation rather than mechanical wear.',
      checks: [
        'Check phase current balance, line voltage, and insulation resistance (megger).',
        'Inspect motor cooling fins, fan shroud, and ambient ventilation.',
        'Confirm valve position and process load are within motor nameplate rating.'
      ]
    },
    {
      id: 'impeller_degradation', component: 'hydraulic_path', label: 'Impeller / hydraulic degradation',
      support: { flow_m3h: 0.95, discharge_kpa: 0.85, suction_kpa: 0.25, speed_rpm: 0.2 },
      rationale: 'Falling flow and discharge pressure at steady speed and healthy suction point ' +
                 'to hydraulic loss such as impeller erosion, wear-ring clearance, or internal ' +
                 'recirculation rather than bearing or suction faults.',
      checks: [
        'Compare measured head-flow point against the OEM pump curve.',
        'Inspect impeller vanes, wear-ring clearance, and internal recirculation.',
        'Verify discharge check valve and flow meter calibration.'
      ]
    },
    {
      id: 'suction_starved', component: 'flow_path', label: 'Suction restriction / cavitation-like',
      support: { suction_kpa: 1.0, vibration_mms: 0.4, flow_m3h: 0.65 },
      rationale: 'A falling suction pressure together with flow loss and elevated vibration ' +
                 'indicates starved suction or incipient cavitation (vapor bubble collapse).',
      checks: [
        'Inspect suction strainer, foot valve, and inlet isolation valve position.',
        'Check suction tank level and estimate NPSHa vs OEM NPSHr.',
        'Listen for crackling/gravel noise indicative of cavitation.'
      ]
    }
  ];

  function val(channelScores, ch) {
    return channelScores && channelScores[ch] ? (channelScores[ch].score || 0) : 0;
  }

  function rank(channelScores) {
    var vib = val(channelScores, 'vibration_mms');
    var brg = val(channelScores, 'bearing_temp_c');
    var cur = val(channelScores, 'motor_current_a');
    var mt  = val(channelScores, 'motor_temp_c');
    var flw = val(channelScores, 'flow_m3h');
    var dsc = val(channelScores, 'discharge_kpa');
    var suc = val(channelScores, 'suction_kpa');

    var results = HYPOTHESES.map(function (h) {
      var total = 0, weight = 0, evidence = [], contradicting = [];
      for (var ch in h.support) {
        var w = h.support[ch];
        var s = val(channelScores, ch);
        total += w * s;
        weight += w;
        if (s > 0.08) {
          evidence.push({ channel: ch, signal: channelScores[ch].signal, score: s, weight: w });
        } else if (w >= 0.65) {
          contradicting.push(ch);
        }
      }
      var score = weight > 0 ? Math.min(1, total / weight) : 0;

      if (h.id === 'bearing_wear') {
        if (vib > 0.25 && brg > 0.22) score = Math.min(1, score + 0.16);
        if (vib > 0.25 && brg < 0.10) score *= 0.72;
        if (cur > 0.45 && mt > 0.45 && vib < 0.25) score *= 0.55;
        if (suc > 0.30) score *= 0.70;
      }
      if (h.id === 'motor_overload') {
        if (cur > 0.25 && mt > 0.22) score = Math.min(1, score + 0.18);
        if (cur > 0.25 && mt < 0.10) score *= 0.78;
        if (vib > 0.45 && brg > 0.45 && cur < 0.30) score *= 0.50;
      }
      if (h.id === 'impeller_degradation') {
        if (flw > 0.22 && dsc > 0.22 && suc < 0.20) score = Math.min(1, score + 0.28);
        if (dsc > 0.25 && suc < 0.18 && cur < 0.25) score = Math.min(1, score + 0.12);
        if (suc > 0.28) score *= 0.42; // suction collapse points to starvation, not impeller
        if (cur > 0.45 && mt > 0.45) score *= 0.50;
        if (vib > 0.50 && brg > 0.45) score *= 0.50;
      }
      if (h.id === 'suction_starved') {
        if (suc > 0.22) score = Math.min(1, score + 0.34);
        else score *= 0.45;
        if (suc > 0.22 && flw > 0.22) score = Math.min(1, score + 0.12);
      }

      return {
        id: h.id, component: h.component, label: h.label,
        score: Math.round(score * 1000) / 1000,
        rationale: h.rationale,
        evidence: evidence,
        contradicting: contradicting,
        checks: h.checks.slice()
      };
    });

    results.sort(function (a, b) { return b.score - a.score; });

    var top = results[0] ? results[0].score : 0;
    var second = results[1] ? results[1].score : 0;
    var dominance = second > 0 ? top / (top + second) : (top > 0 ? 1 : 0);
    results.forEach(function (r, i) {
      // Heuristic evidence-separation score (uncalibrated — NOT a field failure probability)
      r.confidence = i === 0 ? Math.min(0.98, 0.35 + 0.5 * top * dominance + 0.15 * top)
                             : Math.min(0.6, r.score * 0.6);
      r.confidenceType = 'heuristic-score';
      var totalCueCount = (r.evidence ? r.evidence.length : 0) + (r.contradicting ? r.contradicting.length : 0);
      r.supportRatio = totalCueCount > 0 ? Math.round(((r.evidence ? r.evidence.length : 0) / totalCueCount) * 100) / 100 : 0;
      r.scoreGap = i === 0 ? Math.round(Math.max(0, top - second) * 1000) / 1000 : Math.round((r.score - top) * 1000) / 1000;
      if (i === 0 && results[1] && results[1].score > 0.08) {
        r.differential = 'Favored over ' + results[1].label + ' (' +
          Math.round(top * 100) + '% vs ' + Math.round(results[1].score * 100) + '%)';
        r.rankingReason = r.evidence.length + ' corroborating channel(s), ' +
          r.contradicting.length + ' missing primary cue(s); +' +
          Math.round(r.scoreGap * 100) + ' pt lead over ' + results[1].label + '.';
      } else if (i === 0) {
        r.differential = 'Primary match with no strong competing hypothesis.';
        r.rankingReason = r.evidence.length + ' corroborating channel(s)' +
          (r.contradicting.length ? ', ' + r.contradicting.length + ' missing primary cue(s)' : '') +
          '; no runner-up exceeded 8%.';
      } else {
        r.rankingReason = r.evidence.length + ' supporting channel(s)' +
          (r.contradicting.length ? ', missing ' + r.contradicting.join(', ').replace(/_/g, ' ') : '') +
          ' (' + Math.round(r.scoreGap * 100) + ' pts vs top).';
      }
    });

    return results;
  }

  var Diag = { rank: rank, HYPOTHESES: HYPOTHESES };
  if (typeof module !== 'undefined' && module.exports) module.exports = Diag;
  root.PumpDiagnose = Diag;
})(this);
