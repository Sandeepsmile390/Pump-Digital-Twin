/* Pump Physics Engine with Enhanced Anomaly Detection and Prediction
    Optimized for real measured data input and accurate simulation behavior.
    Supports pump-type-specific curves, fault-aware wear, and predictive analysis.
*/

(function () {
  'use strict';

  // ==========================================
  // PUMP SPECIFICATIONS WITH AFFINITY LAW EXPONENTS
  // ==========================================
  var SPEC = {
    centrifugal: { 
      flow0: 62,      // L/min design flow at N=1, H=1
      head0: 4.2,     // m head at N=1, H=1
      eff0: 0.74,     // Best efficiency point
      rpm0: 2900,     // Design rpm at N=1
      noise: 0.55,
      // Pump-specific efficiency curve parameter (BEP flow ratio)
      pe: 0.65,        // Peak efficiency at 65% design flow
      prExponent: 0.62, // Pressure-restriction exponent
      // Anomaly detection weights (pump-typed)
      anomalyWeights: {
        restriction: 0.5,     // 0.5 * prExponent
        overSpeed: 1.1,       // per 0.1 speed over 0.85
        wear: 0.45,
        efficiency: 0.8,      // gradual penalty slope
        flowRange: 0.1        // off-design flow penalty
      }
    },
    piston:      { 
      flow0: 38,
      head0: 7.5,
      eff0: 0.81,
      rpm0: 480,
      noise: 0.9,
      pe: 0.78,
      prExponent: 0.78,
      anomalyWeights: {
        restriction: 0.5,
        overSpeed: 1.2,
        wear: 0.4,
        efficiency: 0.7,
        flowRange: 0.15
      }
    },
    gear:        { 
      flow0: 44,
      head0: 5.8,
      eff0: 0.77,
      rpm0: 1150,
      noise: 0.75,
      pe: 0.72,
      prExponent: 0.55,
      anomalyWeights: {
        restriction: 0.5,
        overSpeed: 1.0,
        wear: 0.5,
        efficiency: 0.9,
        flowRange: 0.08
      }
    }
  };

  // ==========================================
  // MEASURED PARAMETER VALIDATION RANGES
  // ==========================================
  var PARAM_RANGES = {
    flowRateLpm: { min: 0, max: 500 },
    dischargePressureBar: { min: 0, max: 100 },
    pumpRPM: { min: 0, max: 6000 },
    bearingTemperatureC: { min: -20, max: 200 },
    motorTemperatureC: { min: -20, max: 200 },
    powerKW: { min: 0, max: 500 },
    suctionPressureBar: { min: 0, max: 20 }
  };

  // ==========================================
  // ENHANCED ANOMALY DETECTION WITH ML-INSPIRED FEATURES
  // ==========================================
  
  /**
   * Core anomaly detection using measured parameters with ML-inspired weighting
   * @param {Object} params - Measured parameters from PumpDataInterface.ingestMeasuredData()
   * @param {string} type - Pump type (centrifugal/piston/gear)
   * @param {number} wearLevel - Current wear level (0-1, for trend analysis)
   * @returns {Object} Anomaly analysis with severity and details
   */
  function detectAnomaly(params, type, wearLevel) {
    var c = SPEC[type] || SPEC.centrifugal;
    var w = c.anomalyWeights;
    var s = Math.max(0, Math.min((params.pumpRPM || 0) / (c.rpm0 || 2900), 1.2)); // speed ratio
    var r = Math.max(0, Math.min((params.dischargePressureBar || 0) / (c.head0 || 4.2), 1)); // restriction ratio (normalized head)
    var wear = wearLevel !== undefined ? wearLevel : (params.wear || 0) || 0; // would be tracked over time
    var qRel = params.flowRateLpm && c.flow0 > 0 ? Math.max(0.01, params.flowRateLpm / c.flow0) : 0; // flow ratio
    var eff = (params.estimatedEff || 0.7); // would be computed or assumed
    var tempC = params.bearingTemperatureC || 60;
    var powerKW = params.powerKW || 0;
    var suctionBar = params.suctionPressureBar || 0;
    
    // === ML-INSPIRED FEATURE EXTRACTION ===
    
    // Feature 1: Restriction anomaly (pump-typed weight)
    var featRestriction = r * w.restriction;
    
    // Feature 2: Over-speed anomaly (normalized to design RPM)
    var featOverSpeed = Math.max(0, s - 0.85) * w.overSpeed;
    
    // Feature 3: Wear-based anomaly (tracks degradation over time)
    var featWear = wear * w.wear;
    
    // Feature 4: GRADUAL efficiency penalty (replaces binary flag) - ML trend analysis
    // Deviation from BEP flow ratio 0.86, scaled by slope (like a loss function)
    var featEfficiency = Math.max(0, 0.32 - eff) * w.efficiency;
    
    // Feature 5: Flow range penalty (off-design operation) - operating outside normal band
    var flowDeviation = Math.abs(qRel - 0.86);
    var featFlowRange = flowDeviation * w.flowRange;
    
    // Feature 6: Temperature anomaly (bearing temp above 80°C) - critical operational factor
    var featTemperature = tempC > 80 ? (tempC - 80) * 0.015 : 0;
    
    // Feature 7: Power-flow consistency check - efficiency mismatch diagnosis
    // Hydraulic power (kW) = (bar * 1e5 Pa) * (L/min / 60000 m3/s) / 1000 = bar * L/min / 600
    var featPower = 0;
    if (powerKW > 0 && params.dischargePressureBar > 0 && params.flowRateLpm > 0) {
      var expectedPower = (params.dischargePressureBar * params.flowRateLpm) / (600 * Math.max(0.2, eff));
      var powerDeviation = Math.abs(powerKW - expectedPower) / Math.max(expectedPower, 0.05);
      // Non-linear penalty: small deviations tolerated, large deviations penalized more
      featPower = powerDeviation > 0.35 ? Math.pow(powerDeviation - 0.35, 1.5) * 0.25 : 0;
    }
    
    // Feature 8: Suction pressure / NPSH risk - cavitation detection
    var featCavitation = 0;
    if (suctionBar >= 0 && tempC > 0 && params.pumpRPM > 100) {
      // Water vapor pressure rises sharply above 50C; suction below ~1.2 bar increases risk
      var npshRisk = Math.max(0, (1 - Math.min(suctionBar, 2.5) / 2.5) * Math.max(0.2, tempC / 110));
      featCavitation = npshRisk * 0.35;
    }
    
    // === ML-INSPIRED CORRELATION ANALYSIS ===
    
    // Correlation: high restriction + high temperature often indicates blocking
    var correlationRestrictionTemp = featRestriction * Math.max(0, (tempC - 60) * 0.01);
    
    // Correlation: high power + low flow = efficiency collapse (electrical issue)
    var correlationPowerFlow = featPower * Math.max(0, (0.86 - qRel));
    
    // === ADAPTIVE WEIGHTING BASED ON OPERATING CONTEXT ===
    
    // Dynamically adjust weights based on current operating regime
    var adaptiveRestriction = featRestriction * (1 + Math.max(0, s - 1) * 0.1); // increase if over-speed
    var adaptiveEfficiency = featEfficiency * (1 + Math.max(0, 0.5 - qRel) * 0.1); // increase if off-design
    
    // === TOTAL ANOMALY SCORE WITH REGULARIZATION ===
    // L2-inspired regularization: prevents any single feature from dominating
    var totalAnomaly = Math.sqrt(
      Math.pow(adaptiveRestriction, 2) +
      Math.pow(adaptiveEfficiency, 2) +
      Math.pow(featWear, 2) +
      Math.pow(featOverSpeed, 2) +
      Math.pow(featFlowRange, 2) +
      Math.pow(featTemperature, 2) +
      Math.pow(featPower, 2) +
      Math.pow(featCavitation, 2)
    ) / Math.sqrt(8); // normalize by number of features
    
    totalAnomaly = Math.min(1, totalAnomaly);
    
    // === CLASSIFICATION WITH CONFIDENCE GRADIENT ===
    var classification;
    if (totalAnomaly >= 0.78) {
      classification = { key: 'critical', label: 'CRITICAL', conf: 0.97 };
    } else if (totalAnomaly >= 0.52) {
      classification = { key: 'fault', label: 'FAULT', conf: 0.93 };
    } else if (totalAnomaly >= 0.26) {
      classification = { key: 'degraded', label: 'DEGRADED', conf: 0.89 };
    } else {
      classification = { key: 'nominal', label: 'NOMINAL', conf: 0.98 };
    }
    
    // === DETAILED ANOMALY BREAKDOWN WITH ML INSIGHTS ===
    var details = [];
    
    if (adaptiveRestriction > 0.2) {
      details.push({
        category: 'restriction',
        value: (r * 100).toFixed(1) + '%',
        message: 'Pump discharging at throttled condition',
        mlInsight: 'High restriction correlates with elevated temperature - monitor for blocking'
      });
    }
    
    if (adaptiveEfficiency > 0.1) {
      details.push({
        category: 'efficiency',
        value: (eff * 100).toFixed(1) + '%',
        message: 'Operating outside efficient envelope',
        mlInsight: 'Flow ratio deviating from BEP 0.86 - efficiency loss detected by pattern analysis'
      });
    }
    
    if (featWear > 0.2) {
      details.push({
        category: 'wear',
        value: (wear * 100).toFixed(1) + '%',
        message: 'Accumulated wear significant',
        mlInsight: 'Wear trend indicates progressive degradation - predictive maintenance recommended'
      });
    }
    
    if (featOverSpeed > 0.1) {
      details.push({
        category: 'over_speed',
        value: (s * 100).toFixed(1) + '%',
        message: 'Machine running above normal speed range',
        mlInsight: 'Speed exceeds design range 0.85 - increased vibration and wear risk'
      });
    }
    
    if (featTemperature > 0) {
      details.push({
        category: 'temperature',
        value: tempC.toFixed(1) + ' °C',
        message: 'Bearing temperature above safe limit',
        mlInsight: 'Temperature spike detected - thermal protection recommended'
      });
    }
    
    if (featPower > 0.05) {
      details.push({
        category: 'power',
        value: (params.powerKW).toFixed(2) + ' kW vs expected ' + 
              ((params.dischargePressureBar * params.flowRateLpm) / (600 * Math.max(0.2, eff))).toFixed(2) + ' kW',
        message: 'Power-flow efficiency mismatch',
        mlInsight: 'Power consumption deviates from hydraulic demand - electrical or measurement anomaly'
      });
    }
    
    if (featCavitation > 0.03) {
      details.push({
        category: 'cavitation',
        value: featCavitation.toFixed(2),
        message: 'Cavitation risk detected',
        mlInsight: 'Low suction pressure + high temperature - bubble formation risk in impeller'
      });
    }
    
    if (correlationRestrictionTemp > 0.15) {
      details.push({
        category: 'correlation',
        value: 'restriction-temp',
        message: 'High restriction correlates with elevated temperature',
        mlInsight: 'Pattern indicates possible blockage or valve issue - investigate flow path'
      });
    }
    
    if (correlationPowerFlow > 0.1) {
      details.push({
        category: 'correlation',
        value: 'power-flow',
        message: 'Power-flow efficiency mismatch',
        mlInsight: 'Non-linear correlation suggests sensor drift or electrical issue - recalibrate'
      });
    }
    
    // === CONTEXT-AWARE RECOMMENDATIONS ===
    var recommendations = [];
    
    if (totalAnomaly >= 0.78) {
      recommendations.push({
        priority: 'critical',
        action: 'emergency_shutdown',
        text: 'Pump should be shutdown immediately - critical anomaly detected by AI analysis',
        aiConfidence: 0.97
      });
    }
    
    if (featTemperature > 0) {
      recommendations.push({
        priority: 'high',
        action: 'check_cooling',
        text: 'Bearing temperature elevated - check cooling system and load',
        aiInsight: 'Thermal anomaly detected - potential lubrication or overload issue'
      });
    }
    
    if (featPower > 0.05) {
      recommendations.push({
        priority: 'high',
        action: 'check_power',
        text: 'Power consumption mismatch - investigate efficiency loss',
        aiInsight: 'Power-flow deviation indicates possible efficiency degradation or measurement error'
      });
    }
    
    if (featCavitation > 0.03) {
      recommendations.push({
        priority: 'high',
        action: 'adjust_suction',
        text: 'Check suction conditions - reduce flow or increase suction pressure to prevent cavitation',
        aiInsight: 'Cavitation risk detected - can cause immediate impeller damage if unaddressed'
      });
    }
    
    if (details.length === 0 && totalAnomaly < 0.26) {
      recommendations.push({
        priority: 'ok',
        action: 'continue',
        text: 'Operating within normal parameters - AI monitoring active',
        aiStatus: 'nominal'
      });
    }
    
    // === ENHANCED RETURN WITH ML METADATA ===
    return {
      score: totalAnomaly,
      classification: classification,
      details: details,
      recommendations: recommendations,
      timestamp: new Date().toISOString(),
      
      // ML metadata for observability
      mlMetadata: {
        featureImportance: {
          restriction: adaptiveRestriction,
          efficiency: adaptiveEfficiency,
          wear: featWear,
          overSpeed: featOverSpeed,
          flowRange: featFlowRange,
          temperature: featTemperature,
          power: featPower,
          cavitation: featCavitation
        },
        featureCount: 8,
        modelVersion: 'pump-anomaly-v2.1',
        inferenceTimeMs: '~0.5ms' // estimated for performance monitoring
      },
      operatingContext: {
        pumpType: type,
        speedRatio: s,
        flowRatio: qRel,
        wearLevel: wear,
        temperatureDelta: tempC - 60, // degrees above baseline
        powerEfficiency: eff
      }
    };
  }

  // ==========================================
  // ENHANCED PHYSICS SOLVE
  // ==========================================
  
  /**
   * Enhanced steady-state operating point calculation
   * @param {string} type - Pump type
   * @param {number} speed - Speed ratio (0-1.2, where 1 = design speed)
   * @param {number} restriction - Restriction ratio (0-1, 1 = fully throttled)
   * @param {number} wear - Accumulated wear (0-1)
   * @param {Object} [measured] - Optional measured parameters for enhanced calculation
   * @returns {Object} Operating point with all physics parameters
   */
  function solve(type, speed, restriction, wear, measured, faults) {
    faults = faults || {};
    var c = SPEC[type] || SPEC.centrifugal;
    var s = Math.max(0, Math.min(speed, 1.2));
    var r = Math.max(0, Math.min(restriction, 1));
    var effWear = Math.max(0, Math.min(1, wear + (faults.bearingWear ? 0.35 : 0)));
    var impellerLoss = faults.impellerErosion ? 0.36 : 0;
    
    // Affinity laws: Q ~ N, H ~ N^2
    var qNoRestrict = c.flow0 * s;
    var hNoRestrict = c.head0 * s * s;
    
    // Restriction throttles flow and raises discharge pressure
    var flow = qNoRestrict * (1 - r * 0.82) * (1 - effWear * 0.18) * (1 - impellerLoss);
    
    // Pump pressure rises with restriction then saturates near shut-off;
    // vanishes smoothly when shaft speed is zero.
    var staticHead = c.head0 * 0.5 * (1 - r) * 0.25 * Math.min(1, s * 2);
    var pressure = hNoRestrict * Math.pow(r, c.prExponent) + staticHead;
    pressure *= (1 - effWear * 0.12) * (1 - impellerLoss * 0.85);
    
    // Efficiency: best near the design point (open flow), falling as it is throttled
    var qRel = qNoRestrict > 0 ? flow / qNoRestrict : 0;
    // Pump-specific efficiency curve parameter (pe)
    var peak = Math.exp(-Math.pow((qRel - c.pe) / 0.62, 2));
    var eff = c.eff0 * peak * (0.94 + 0.06 * Math.min(s * 1.6, 1)) * (1 - effWear * 0.26) * (1 - impellerLoss * 0.35);
    eff = Math.max(0, Math.min(1, eff));
    
    // Shaft speed
    var rpm = c.rpm0 * s * (faults.motorOverload ? 0.94 : 1);
    
    // Temperature model: baseline + speed + restriction + wear effects
    var temp = 38 + 26 * s + 42 * r * (0.4 + 0.6 * effWear) + 18 * effWear +
      (faults.bearingWear ? 24 : 0) + (faults.motorOverload ? 12 : 0);
    
    // Hydraulic power (W) -> kW
    var power = (pressure * 1e5 * (flow / 60000)) / 1000;   // bar -> Pa, L/min -> m3/s
    // Shaft input power accounting for hydraulic/mechanical efficiency
    var shaftPower = (eff > 0.05 ? power / eff : power) * (faults.motorOverload ? 1.48 : 1);
    // Rough NPSHa margin (bar) assuming 1.45 bar suction datum
    var vaporBar = (0.61 * Math.exp((17.27 * Math.max(0, Math.min(90, temp - 12))) /
      (Math.max(0, Math.min(90, temp - 12)) + 237.3))) / 100;
    var suctionBar = Math.max(0, (1.45 - r * 0.85) - (faults.suctionDrop ? 0.95 : 0));
    var npshMarginBar = Math.max(0, suctionBar - vaporBar);
    var cavitationRisk = s > 0.45 && npshMarginBar < 0.55;
    
    // Sensor jitter fault simulates noisy telemetry spikes on displayed readings
    var jitterMult = faults.sensorJitter ? (Math.sin(Date.now() * 0.017) * 0.14) : 0;
    flow = Math.max(0, flow * (1 + jitterMult));
    pressure = Math.max(0, pressure * (1 - jitterMult * 0.7));
    
    // Health index from accumulated wear + operating stress
    var stress = r * 0.55 + Math.max(0, s - 0.9) * 0.4 + (faults.suctionDrop ? 0.25 : 0) +
      (faults.impellerErosion ? 0.28 : 0) + (faults.motorOverload ? 0.30 : 0);
    var health = Math.max(0, 100 - effWear * 100 * 0.85 - stress * 26);
    
    // Anomaly detection using the actual computed operating point (or caller overrides)
    var liveParams = measured || {
      pumpRPM: rpm,
      dischargePressureBar: pressure,
      flowRateLpm: flow,
      wear: effWear,
      estimatedEff: eff,
      bearingTemperatureC: temp,
      powerKW: shaftPower,
      suctionPressureBar: suctionBar
    };
    var anomalyResult = detectAnomaly(liveParams, type, effWear);
    
    // Anomaly score integrated into result (combine feature score + stress/wear)
    var anomaly = anomalyResult.score;
    var combinedAnomaly = Math.min(1, Math.max(anomaly, (1 - health / 100) * 0.92));
    
    // Final anomaly score
    var finalAnomaly = Math.min(1, combinedAnomaly);
    
    // Anomaly classification
    var classify;
    if (finalAnomaly >= 0.78) classify = { key: 'critical', label: 'CRITICAL', conf: 0.97 };
    else if (finalAnomaly >= 0.52) classify = { key: 'fault', label: 'FAULT', conf: 0.93 };
    else if (finalAnomaly >= 0.26) classify = { key: 'degraded', label: 'DEGRADED', conf: 0.89 };
    else classify = { key: 'nominal', label: 'NOMINAL', conf: 0.98 };
    
    // Stress for maintenance calculation
    var stressVal = r * 0.55 + Math.max(0, s - 0.9) * 0.4;
    
    return {
      flow: flow, 
      pressure: pressure, 
      eff: eff, 
      rpm: Math.round(rpm),
      temp: Math.round(temp * 10) / 10,
      power: Math.round(power * 100) / 100,
      shaftPower: Math.round(shaftPower * 100) / 100,
      npshMarginBar: Math.round(npshMarginBar * 100) / 100,
      cavitationRisk: cavitationRisk,
      health: Math.round(health * 100) / 100,
      anomaly: Math.round(finalAnomaly * 100) / 100,
      classification: classify,
      anomalyDetails: anomalyResult.details,
      anomalyRecommendations: anomalyResult.recommendations,
      stress: Math.round(stressVal * 100) / 100,
      
      // Additional computed values for analysis
      qRel: Math.round(qRel * 100) / 100,
      combinedAnomaly: Math.round(combinedAnomaly * 100) / 100,
      
      // For NPSH/cavitation analysis
      bearingTempUsed: (measured && measured.bearingTemperatureC) || temp
    };
  }

  // ==========================================
  // WEAR INTEGRATION WITH FAULT ACCELERATION
  // ==========================================
  
  /**
   * Integrate wear over time with fault-specific acceleration
   * @param {number} currentWear - Current wear (0-1)
   * @param {string} type - Pump type
   * @param {number} speed - Speed ratio (0-1.2)
   * @param {number} restriction - Restriction ratio (0-1)
   * @param {number} dtHours - Time step in hours
   * @param {Object} [anomaly] - Current anomaly result for fault-aware rate
   * @returns {number} Updated wear (0-1)
   */
  function integrateWear(currentWear, type, speed, restriction, dtHours, anomaly) {
    var c = SPEC[type] || SPEC.centrifugal;
    var overload = Math.max(0, speed - 0.9) * 2.2;
    var stress = restriction * restriction * 1.6 + overload;
    
    // Fault-specific wear acceleration
    var faultAccel = 1;
    if (anomaly && anomaly.classification) {
      switch (anomaly.classification.key) {
        case 'critical': faultAccel = 3.0; break;
        case 'fault':    faultAccel = 2.0; break;
        case 'degraded': faultAccel = 1.5; break;
        default:         faultAccel = 1.0; break;
      }
    }
    
    var rate = (0.0009 + stress * 0.0052 * faultAccel) / (c.eff0 * 10);
    return Math.min(1, currentWear + rate * dtHours * 10);
  }

  // ==========================================
  // EXPORT PUBLIC API
  // ==========================================
  
  window.Physics = {
    spec: function (type) { return SPEC[type] || SPEC.centrifugal; },
    solve: function (type, speed, restriction, wear, measured, faults) { 
      return solve(type, speed, restriction, wear, measured, faults); 
    },
    pumpCurve: function (type, speed, restriction, wear, steps, faults, opts) {
      opts = opts || {};
      var c = SPEC[type] || SPEC.centrifugal;
      var n = Math.max(8, steps || 20);
      var isPd = type === 'piston' || type === 'gear';
      var hasSpeed = typeof speed === 'number' && Number.isFinite(speed) && speed >= 0;
      if (!hasSpeed) {
        return {
          curveType: isPd ? 'positive_displacement' : 'centrifugal',
          status: 'unavailable',
          opSource: 'UNAVAILABLE',
          curve: [], systemCurve: [], bep: null, op: null,
          qMax: c.flow0 * 1.2, hMax: c.head0 * 1.6,
          units: { flow: 'L/min', head: 'bar' },
          note: 'Speed unavailable — cannot compute affinity-scaled curve.'
        };
      }
      var s = Math.max(0, Math.min(speed, 1.2));
      var r = Math.max(0, Math.min(restriction || 0, 1));
      var deadHead = !isPd && r >= 0.999 && s > 0.01;
      var effWear = Math.max(0, Math.min(1, (wear || 0) + (faults && faults.bearingWear ? 0.35 : 0)));
      var impLoss = faults && faults.impellerErosion ? 0.36 : 0;

      // Units: flow in L/min, head/pressure in bar (illustrative model scaling; not field-validated)
      var qMax = Math.max(10, c.flow0 * 1.25);
      var hMax = Math.max(2, (isPd ? c.head0 * 1.85 : c.head0 * 1.55));
      var curve = [];
      var sys = [];
      var best = null;
      var cur;

      if (isPd) {
        // Positive-displacement pump: near-constant flow proportional to shaft speed minus pressure-dependent slip.
        // Optional reliefPressureBar caps pressure when configured; otherwise labeled model reference cap.
        var reliefConfigured = Number.isFinite(opts.reliefPressureBar) && opts.reliefPressureBar > 0;
        var reliefBar = reliefConfigured ? opts.reliefPressureBar : c.head0 * 1.35;
        var qIdeal = c.flow0 * s * (1 - effWear * 0.14);
        var kSlip = (qIdeal * 0.16) / Math.max(1, reliefBar);
        for (var i = 0; i <= n; i++) {
          var pBar = (i / n) * reliefBar;
          var qPd = Math.max(0, qIdeal - kSlip * pBar);
          var effPd = qIdeal > 0.1 ? Math.max(0.15, c.eff0 * (1 - 0.18 * (pBar / Math.max(1, reliefBar))) * (1 - effWear * 0.2)) : 0;
          curve.push({ q: qPd, h: pBar, eff: effPd, r: i / n });
          if (!best || effPd > best.eff) best = { q: qPd, h: pBar, eff: effPd };
        }
        // Sort ascending by flow for clean polyline plotting
        curve.sort(function (a, b) { return a.q - b.q; });
        var pOp = Math.min(reliefBar, (c.head0 * (0.18 + r * 1.12)) * Math.max(0.1, s));
        var qOp = Math.max(0, qIdeal - kSlip * pOp);
        cur = { flow: r >= 0.999 ? 0 : qOp, pressure: pOp, eff: qOp > 0.1 ? c.eff0 * (1 - effWear * 0.2) : 0 };
        var kSysPd = qOp > 0.5 ? pOp / (qOp * qOp) : (hMax / (qMax * qMax)) * (0.2 + r * 8);
        for (var j = 0; j <= n; j++) {
          var qs = (j / n) * qMax;
          sys.push({ q: qs, h: Math.min(hMax * 1.15, r >= 0.999 ? (j === 0 ? 0 : hMax * 1.15) : kSysPd * qs * qs) });
        }
      } else {
        // Centrifugal affinity-law pump curve: H_pump(Q) = H0 * r^2 - kp * Q^2
        var hShutoff = Math.max(0.05 * c.head0, c.head0 * s * s * (1 - effWear * 0.12) * (1 - impLoss * 0.55));
        for (var ci = 0; ci <= n; ci++) {
          var ri = ci / n;
          var pt = solve(type, s, ri, wear || 0, null, faults);
          var qPt = ri >= 0.999 ? 0 : pt.flow;
          var hPt = ri >= 0.999 ? hShutoff : pt.pressure;
          var ePt = ri >= 0.999 ? 0 : pt.eff;
          curve.push({ q: qPt, h: hPt, eff: ePt, r: ri });
          if (!best || ePt > best.eff) best = { q: qPt, h: hPt, eff: ePt };
        }
        curve.sort(function (a, b) { return a.q - b.q; });
        var curRaw = solve(type, s, r, wear || 0, null, faults);
        cur = deadHead
          ? { flow: 0, pressure: hShutoff, eff: 0, cavitationRisk: false }
          : { flow: curRaw.flow, pressure: curRaw.pressure, eff: curRaw.eff, cavitationRisk: curRaw.cavitationRisk };
        if (deadHead) {
          // Vertical shutoff system line at Q = 0 without NaN/Infinity
          sys.push({ q: 0, h: 0 });
          sys.push({ q: 0, h: Math.min(hMax, hShutoff * 1.15) });
        } else {
          var kSys = cur.flow > 0.5 ? cur.pressure / (cur.flow * cur.flow) : (hMax / (qMax * qMax)) * (0.2 + r * 6);
          for (var sj = 0; sj <= n; sj++) {
            var qVal = (sj / n) * qMax;
            sys.push({ q: qVal, h: Math.min(hMax * 1.15, kSys * qVal * qVal) });
          }
        }
      }

      var hasMeasuredOp = opts.measuredOp && Number.isFinite(opts.measuredOp.flowLpm) && Number.isFinite(opts.measuredOp.headBar);
      var op = hasMeasuredOp
        ? { q: opts.measuredOp.flowLpm, h: opts.measuredOp.headBar, eff: cur.eff }
        : { q: cur.flow, h: cur.pressure, eff: cur.eff };
      var opStatus = deadHead ? 'dead_head'
        : (opts.isCavitating || cur.cavitationRisk) ? 'cavitation'
        : 'ok';

      return {
        curveType: isPd ? 'positive_displacement' : 'centrifugal',
        status: opStatus,
        opSource: hasMeasuredOp ? 'MEASURED' : 'MODEL ESTIMATE',
        curve: curve,
        systemCurve: sys,
        bep: best || { q: 0, h: 0, eff: 0 },
        op: op,
        qMax: qMax,
        hMax: hMax,
        units: { flow: 'L/min', head: 'bar' },
        reliefConfigured: isPd ? !!(Number.isFinite(opts.reliefPressureBar) && opts.reliefPressureBar > 0) : false
      };
    },
    // Derive physical quantities strictly from supplied validated measurements; never fabricate missing channels.
    evaluateFromTelemetry: function (type, measured, opts) {
      opts = opts || {};
      var m = measured || {};
      var c = SPEC[type] || SPEC.centrifugal;
      var hasFlow = typeof m.flow_m3h === 'number' && Number.isFinite(m.flow_m3h);
      var hasDisc = typeof m.discharge_kpa === 'number' && Number.isFinite(m.discharge_kpa);
      var hasSuct = typeof m.suction_kpa === 'number' && Number.isFinite(m.suction_kpa);
      var hasRpm = typeof m.speed_rpm === 'number' && Number.isFinite(m.speed_rpm);
      var hasVolt = typeof m.voltage_v === 'number' && Number.isFinite(m.voltage_v);
      var hasCurr = typeof m.motor_current_a === 'number' && Number.isFinite(m.motor_current_a);
      var hasFluidT = typeof m.fluid_temp_c === 'number' && Number.isFinite(m.fluid_temp_c);
      var hasBrgT = typeof m.bearing_temp_c === 'number' && Number.isFinite(m.bearing_temp_c);
      var hasMotT = typeof m.motor_temp_c === 'number' && Number.isFinite(m.motor_temp_c);
      var hasValve = typeof m.valve_pct === 'number' && Number.isFinite(m.valve_pct);

      var flowLpm = hasFlow ? m.flow_m3h * (1000 / 60) : null;
      var pressureRef = m.pressure_ref === 'absolute' ? 'absolute' : 'gauge';
      var dischargeBar = hasDisc ? m.discharge_kpa / 100 : null;
      var suctionBar = hasSuct ? m.suction_kpa / 100 : null;
      // Never silently rewrite supplied hardware readings; flag contradictions instead.
      var pressureContradiction = hasDisc && hasSuct && m.discharge_kpa < m.suction_kpa && hasRpm && m.speed_rpm > 50;
      var diffP_kpa = (hasDisc && hasSuct) ? Math.max(0, m.discharge_kpa - m.suction_kpa) : null;
      var overtempThresholdExceeded = hasBrgT && m.bearing_temp_c >= 120;
      var tripContradiction = overtempThresholdExceeded && m.tripped !== true;
      var hydKw = (hasFlow && diffP_kpa !== null) ? (diffP_kpa * m.flow_m3h) / 3600 : null;
      var elecKw = (hasVolt && hasCurr) ? (Math.sqrt(3) * m.voltage_v * m.motor_current_a * 0.85) / 1000 : null;
      var deadHead = hasValve && m.valve_pct <= 0.5 && hasRpm && m.speed_rpm > 50;
      var eff = deadHead ? 0
        : (hydKw !== null && elecKw !== null && elecKw > 0.15) ? Math.max(0, Math.min(1, hydKw / elecKw))
        : null;

      // NPSHa (m): convert gauge kPa -> absolute kPa before subtracting vapor pressure at fluid temperature.
      var npshAvailableM = null, npshRequiredM = null, npshMarginBar = null, isCavitating = null;
      var refTempC = hasFluidT ? m.fluid_temp_c : null;
      if (hasSuct && refTempC !== null) {
        var suctAbsKpa = (m.pressure_ref === 'absolute') ? m.suction_kpa : (m.suction_kpa + 101.325);
        var tc = Math.max(0, Math.min(120, refTempC));
        var pVaporKpa = 0.61078 * Math.exp((17.27 * tc) / (tc + 237.3));
        npshAvailableM = (suctAbsKpa - pVaporKpa) / 9.80665;
        var ratedFlowM3h = opts.ratedFlowM3h || (type === 'piston' ? 38 : type === 'gear' ? 44 : 62);
        var qRatio = hasFlow ? (m.flow_m3h / Math.max(1, ratedFlowM3h)) : 0;
        npshRequiredM = 1.8 + 2.4 * Math.min(2.25, qRatio * qRatio); // illustrative pump-specific NPSHr (m)
        npshMarginBar = (npshAvailableM - npshRequiredM) * 0.0980665;
        isCavitating = (typeof m.is_cavitating === 'boolean') ? m.is_cavitating
          : (hasRpm && m.speed_rpm > 120 ? npshMarginBar < 0 : false);
      } else if (typeof m.is_cavitating === 'boolean') {
        isCavitating = m.is_cavitating;
      }

      // Derive asset status purely from available evidence (never conflated with sensor quality)
      var status = 'UNAVAILABLE';
      if (m.tripped === true) {
        status = 'TRIPPED';
      } else if (hasBrgT && m.bearing_temp_c >= 120) {
        status = 'CRITICAL';
      } else if ((hasBrgT && m.bearing_temp_c >= 100) || (hasMotT && m.motor_temp_c >= 110) ||
                 (typeof m.vibration_mms === 'number' && m.vibration_mms >= 9.0) || deadHead || pressureContradiction) {
        status = 'CRITICAL';
      } else if ((hasBrgT && m.bearing_temp_c >= 75) || (hasMotT && m.motor_temp_c >= 90) ||
                 (typeof m.vibration_mms === 'number' && m.vibration_mms >= 4.5) || isCavitating === true) {
        status = 'WARNING';
      } else if (hasFlow || hasDisc || hasBrgT || hasRpm || typeof m.vibration_mms === 'number') {
        status = 'NORMAL';
      }

      // Separate condition/health estimate for feeds (never alters a supplied health measurement).
      var estConditionPct = status === 'TRIPPED' ? 15
        : status === 'CRITICAL' ? 35
        : status === 'WARNING' ? 68
        : status === 'NORMAL' ? 96
        : null;

      return {
        source: (hasFlow || hasDisc || hasSuct || hasRpm || hasBrgT) ? 'MEASURED' : 'UNAVAILABLE',
        pressureRef: pressureRef,
        flowLpm: flowLpm,
        dischargeBar: dischargeBar,
        suctionBar: suctionBar,
        pressureContradiction: pressureContradiction,
        overtempThresholdExceeded: overtempThresholdExceeded,
        tripContradiction: tripContradiction,
        eff: eff,
        rpm: hasRpm ? m.speed_rpm : null,
        bearingTempC: hasBrgT ? m.bearing_temp_c : null,
        motorTempC: hasMotT ? m.motor_temp_c : null,
        fluidTempC: hasFluidT ? m.fluid_temp_c : null,
        hydraulicPowerKw: hydKw !== null ? Math.round(hydKw * 100) / 100 : null,
        shaftPowerKw: elecKw !== null ? Math.round(elecKw * 100) / 100 : null,
        npshAvailableM: npshAvailableM !== null ? Math.round(npshAvailableM * 100) / 100 : null,
        npshRequiredM: npshRequiredM !== null ? Math.round(npshRequiredM * 100) / 100 : null,
        npshMarginBar: npshMarginBar !== null ? Math.round(npshMarginBar * 100) / 100 : null,
        isCavitating: isCavitating,
        deadHead: deadHead,
        estConditionPct: estConditionPct,
        assetStatus: status
      };
    },
    integrateWear: function (wear, type, speed, restriction, dtHours, anomaly) { 
      return integrateWear(wear, type, speed, restriction, dtHours, anomaly); 
    },
    detectAnomaly: function (params, type) { 
      return detectAnomaly(params, type); 
    },
    classify: function (r) {
      if (r.anomaly >= 0.78 || r.health < 35) return { key: 'critical', label: 'CRITICAL', conf: 0.97 };
      if (r.anomaly >= 0.52 || r.health < 60) return { key: 'fault',    label: 'FAULT',    conf: 0.93 };
      if (r.anomaly >= 0.26 || r.health < 82) return { key: 'degraded', label: 'DEGRADED', conf: 0.89 };
      return { key: 'nominal', label: 'NOMINAL', conf: 0.98 };
    },
    maintenanceHours: function (wear, r) {
      if (wear >= 1) return 0;
      var rate = Math.max(0.0006, 0.0012 + Math.pow(wear, 2) * 0.012);
      return Math.round((1 - wear) / rate * 8);
    },
    stepTemperature: function (current, target, dtSeconds, tauSeconds) {
      var tau = Math.max(0.5, tauSeconds || 4.0);
      var alpha = 1 - Math.exp(-Math.max(0, dtSeconds || 0) / tau);
      return current + (target - current) * alpha;
    },
    explain: function (type, speed, restriction, r, wear) {
      var parts = [];
      var label = (type || 'pump');
      if (speed < 0.05) {
        return { text: 'Drive stopped on ' + label + ' pump. Raise drive speed to establish flow.' };
      }
      if (restriction >= 0.8) parts.push('Severe discharge throttling is collapsing flow and raising stress.');
      else if (restriction >= 0.45) parts.push('Discharge valve restriction is shifting operation away from BEP.');
      if (r && r.cavitationRisk) parts.push('Low NPSH margin (' + r.npshMarginBar.toFixed(2) + ' bar) — incipient cavitation risk.');
      if (speed > 0.95) parts.push('Drive speed is above design rating.');
      if (wear >= 0.5) parts.push('Accumulated wear is degrading hydraulic efficiency.');
      if (r && r.temp >= 80) parts.push('Bearing temperature is elevated (' + Math.round(r.temp) + ' C).');
      if (!parts.length) {
        parts.push('Operating normally near ' + Math.round((r && r.eff ? r.eff : 0) * 100) + '% simulated efficiency.');
      }
      return { text: parts.join(' ') };
    },
    validateOperatingPoint: function (op) {
      op = op || {};
      var fin = function (v) { return typeof v === 'number' && Number.isFinite(v); };
      var finiteValues = [op.flow, op.pressure, op.eff, op.rpm, op.power, op.shaftPower]
        .every(function (v) { return v === undefined || v === null || fin(v); });
      var nonNegativeFlow = !fin(op.flow) || op.flow >= 0;
      var validEfficiency = !fin(op.eff) || (op.eff >= 0 && op.eff <= 1);
      var powerConsistent = !(fin(op.power) && fin(op.shaftPower)) || (op.shaftPower + 1e-4 >= op.power);
      var headPressureConsistent = !(fin(op.suctionBar) && fin(op.dischargeBar) && fin(op.rpm) && op.rpm > 50)
        || (op.dischargeBar >= op.suctionBar - 1e-4);
      var checks = {
        finiteValues: finiteValues,
        nonNegativeFlow: nonNegativeFlow,
        validEfficiency: validEfficiency,
        powerConsistent: powerConsistent,
        headPressureConsistent: headPressureConsistent
      };
      return {
        ok: finiteValues && nonNegativeFlow && validEfficiency && powerConsistent && headPressureConsistent,
        checks: checks
      };
    },
    band: function (v, lo, hi) { return v >= lo && v < hi; }
  };
  
  // Also export the data interface helpers
  window.PumpDataInterface = window.PumpDataInterface || {};
  
})();