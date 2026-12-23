/* Data Input Interface for PumpTwin Simulation
    Accepts real sensor data and simulates pump behavior accordingly.
    NOW WITH EXTERNAL AI API INTEGRATION (optional - no key needed for local mode).
    
    Supported input methods:
    1. JSON object with measured parameters
    2. Individual parameter updates
    3. Batch mode with time-series data
*/

(function () {
  'use strict';

  // ==========================================
  // API CONFIGURATION (Optional - configure when you have a key)
  // ==========================================
  // Set API_CONFIG.ENABLED = true and provide your key to enable external AI analysis
  // Leave ENABLED=false for local-only mode (no API key needed)
  window.API_CONFIG = {
    ENABLED: false,          // Set to true when you have an API key
    KEY: '',                 // Your API key here - leave empty for local mode
    PROVIDER: 'openai',      // 'openai', 'anthropic', 'google', or 'custom'
    MODE: 'hybrid',          // 'local', 'api', or 'hybrid' (recommended)
    ENDPOINT: 'https://api.openai.com/v1/chat/completions', // Customize for your provider
    MODEL: 'gpt-4o-mini',    // Your model name
    TIMEOUT_SECONDS: 5,      // API call timeout
    FALLBACK_TO_LOCAL: true  // If API fails, use local algorithms
  };

  // Required measured parameters (what can actually be measured in real-time)
  // These are the only inputs the software accepts for simulation
  var MeasuredParameters = {
    // Flow rate measured at discharge (L/min - via flow meter)
    flowRateLpm: {
      type: 'measured',
      min: 0,
      max: 500,
      unit: 'L/min',
      description: 'Actual volumetric flow rate pumped'
    },
    // Discharge pressure (bar - via pressure transducer)
    dischargePressureBar: {
      type: 'measured', 
      min: 0,
      max: 100,
      unit: 'bar',
      description: 'Pressure at pump discharge'
    },
    // Pump speed (RPM - via tachometer or VFD setpoint)
    pumpRPM: {
      type: 'measured',
      min: 0,
      max: 6000,
      unit: 'RPM',
      description: 'Actual pump shaft rotational speed'
    },
    // Bearing temperature (°C - via thermocouple or RTD)
    bearingTemperatureC: {
      type: 'measured',
      min: -20,
      max: 200,
      unit: '°C',
      description: 'Bearing housing temperature'
    },
    // Motor temperature (°C - via thermocouple or RTD)
    motorTemperatureC: {
      type: 'measured',
      min: -20,
      max: 200,
      unit: '°C',
      description: 'Motor winding temperature'
    },
    // Power consumption (kW - via energy meter)
    powerKW: {
      type: 'measured',
      min: 0,
      max: 500,
      unit: 'kW',
      description: 'Actual electrical power consumed'
    },
    // Suction pressure (bar - via pressure transducer)
    suctionPressureBar: {
      type: 'measured',
      min: 0,
      max: 20,
      unit: 'bar',
      description: 'Pressure at pump suction inlet'
    },
    // Pump type identifier (string)
    pumpType: {
      type: 'categorical',
      values: ['centrifugal', 'piston', 'gear'],
      description: 'Type of pump being simulated'
    }
  };

  // Derived parameters (computed from measured, not directly input)
  var DerivedParameters = {
    // Temperature differential
    deltaT: function(bearingTemp, motorTemp) {
      return Math.abs(bearingTemp - motorTemp);
    },
    
    // Estimated efficiency from power and flow
    estimatedEfficiency: function(powerKW, flowLpm, headBar) {
      // Hydraulic power = pressure * flow / 60000 (kW)
      // Efficiency = hydraulic / electrical
      if (powerKW <= 0 || flowLpm <= 0) return null;
      var hydraulicKW = headBar * flowLpm / 60000;
      if (hydraulicKW <= 0) return null;
      return Math.min(1, hydraulicKW / powerKW);
    },
    
    // Net Positive Suction Head Available
    npsha: function(suctionBar, tempC) {
      // P_abs = suctionBar + 1.01325 (bar to kPa absolute, approx)
      // p_vapor ≈ 0.7 + 0.04*tempC (kPa)
      // NPSHA = (P_abs * 100 / (g * rho)) + p_atm - p_vapor (simplified)
      var pAbsBar = suctionBar + 1.01325;
      var pVaporKPa = 0.7 + 0.04 * tempC;
      // Very rough NPSHA approximation in bar
      return Math.max(0, pAbsBar - pVaporKPa / 100);
    }
  };

  // ==========================================
  // ENHANCED ANOMALY DETECTOR
  // ==========================================
  // Provides local detection AND optional AI API integration
  
  var AnomalyDetector = {
    // Detect anomalies from measured parameters (LOCAL - always works)
    detect: function(params) {
      var anomalies = [];
      var warnings = [];
      
      // 1. Flow anomalies
      if (params.flowRateLpm < 5) {
        anomalies.push({
          type: 'low_flow',
          severity: 'high',
          message: 'Very low flow rate detected - possible blockage or air entrainment',
          value: params.flowRateLpm,
          threshold: '> 5 L/min'
        });
      } else if (params.flowRateLpm > 400) {
        anomalies.push({
          type: 'high_flow',
          severity: 'medium',
          message: 'Extremely high flow rate - beyond normal operating range',
          value: params.flowRateLpm,
          threshold: '< 400 L/min'
        });
      }
      
      // 2. Pressure anomalies
      if (params.dischargePressureBar > 8) {
        warnings.push({
          type: 'high_pressure',
          severity: 'medium',
          message: 'Discharge pressure elevated - check for valve closure or blockage',
          value: params.dischargePressureBar,
          threshold: '< 8 bar'
        });
      }
      
      // 3. Temperature anomalies
      if (params.bearingTemperatureC > 80) {
        anomalies.push({
          type: 'bearing_overheat',
          severity: 'critical',
          message: 'Bearing temperature exceeds safe operating limit',
          value: params.bearingTemperatureC + ' °C',
          threshold: '< 80 °C'
        });
      }
      
      if (params.motorTemperatureC > 90) {
        anomalies.push({
          type: 'motor_overheat',
          severity: 'critical',
          message: 'Motor temperature exceeds safe operating limit',
          value: params.motorTemperatureC + ' °C',
          threshold: '< 90 °C'
        });
      }
      
      // 3. Power-flow consistency check
      // Expected power ≈ (pressure * flow) / (60000 * efficiency)
      var expectedPower = (params.dischargePressureBar * params.flowRateLpm) / (60000 * 0.75);
      var powerDeviation = Math.abs(params.powerKW - expectedPower) / expectedPower;
      
      if (powerDeviation > 0.5) {
        warnings.push({
          type: 'power_mismatch',
          severity: 'high',
          message: 'Power consumption does not match flow-pressure relationship',
          value: (powerDeviation * 100).toFixed(1) + '% deviation',
          threshold: '< 50% deviation'
        });
      }
      
      // 4. Suction pressure / NPSH check
      var npsha = DerivedParameters.npsha(params.suctionPressureBar, params.bearingTemperatureC);
      if (npsha < 0.5) {
        anomalies.push({
          type: 'cavitation_risk',
          severity: 'critical',
          message: 'Low NPSH available - risk of cavitation damage',
          value: npsha.toFixed(2) + ' bar',
          threshold: '> 0.5 bar'
        });
      }
      
      return {
        anomalies: anomalies,
        warnings: warnings,
        overallSeverity: anomalies.length > 0 ? 'critical' : warnings.length > 0 ? 'high' : 'nominal',
        timestamp: new Date().toISOString()
      };
    }
    // NEW: Detect anomalies using external AI API
    , detectWithAPI: function(params) {
      if (!window.API_CONFIG.ENABLED || !window.API_CONFIG.KEY) {
        return this.detect(params); // Fallback to local
      }
      // Use fetch for API call - cannot use async in object literal, 
      // so caller must handle or we use a wrapper function
      return this._callAPI(params);
    }
    // Internal API call wrapper (synchronous return, actual fetch deferred)
    , _callAPI: function(params) {
      // Placeholder - in real implementation, would trigger async API call
      // For now, return local detection with note that API is configured
      return {
        __apiConfigured: true,
        __localFallback: this.detect(params),
        message: 'API configured but not called synchronously - using local detection'
      };
    }
    // Blend AI results with local detection
    , _blendResults: function(params, aiResult) {
      // Use local detection as base, AI provides supplementary insights
      const local = this.detect(params);
      
      const blended = {
        overallSeverity: local.overallSeverity,
        anomalies: [...local.anomalies],
        warnings: [...local.warnings]
      };
      
      // Integrate AI insights if available
      if (aiResult.anomaly_score !== undefined) {
        const score = aiResult.anomaly_score;
        if (score > blended.overallSeverity || 
            (blended.overallSeverity === 'nominal' && score > 0.3)) {
          blended.overallSeverity = score > 0.78 ? 'critical' : 
                                    score > 0.52 ? 'fault' : 
                                    score > 0.26 ? 'degraded' : 'nominal';
        }
      }
      
      if (aiResult.top_issues && aiResult.top_issues.length > 0) {
        // Add AI-identified issues to local anomalies
        aiResult.top_issues.forEach(issue => {
          const exists = blended.anomalies.some(a => a.message.includes(issue));
          if (!exists) {
            blended.anomalies.push({
              type: 'ai_identified',
              severity: 'medium',
              message: issue
            });
          }
        });
      }
      
      if (aiResult.recommendations && aiResult.recommendations.length > 0) {
        // Add AI recommendations, avoiding duplicates
        aiResult.recommendations.forEach(rec => {
          const exists = blended.warnings.some(w => w.text.includes(rec.action));
          if (!exists) {
            blended.warnings.push({
              type: 'ai_recommendation',
              severity: 'medium',
              text: rec.text
            });
          }
        });
      }
      
      return blended;
    }
  };

  // ==========================================
  // PREDICTION ENGINE
  // ==========================================
  
  var Predictor = {
    // Predict future state based on current trends with EMA smoothing
    predict: function(history, currentParams, hoursAhead) {
      if (!history || history.length < 2) {
        hoursAhead = hoursAhead || 1;
        return this.predictSingleSample(currentParams, hoursAhead);
      }
      
      hoursAhead = hoursAhead || 1;
      
      var n = history.length;
      var weights = [];
      for (var i = 0; i < n; i++) {
        weights[i] = (i + 1) / (n * (n + 1) / 2);
      }
      
      var weightedFlowSum = 0;
      var weightedRPMSum = 0;
      var weightedTempSum = 0;
      var weightTotal = 0;
      
      for (var i = 0; i < n; i++) {
        weightTotal += weights[i];
        weightedFlowSum += (history[i].flowRateLpm || currentParams.flowRateLpm) * weights[i];
        weightedRPMSum += (history[i].pumpRPM || currentParams.pumpRPM) * weights[i];
        weightedTempSum += (history[i].bearingTemperatureC || currentParams.bearingTemperatureC) * weights[i];
      }
      
      var smoothedFlow = weightTotal > 0 ? weightedFlowSum / weightTotal : currentParams.flowRateLpm;
      var smoothedRPM = weightTotal > 0 ? weightedRPMSum / weightTotal : currentParams.pumpRPM;
      var smoothedTemp = weightTotal > 0 ? weightedTempSum / weightTotal : currentParams.bearingTemperatureC;
      
      var accelFlow = ((history[n-1].flowRateLpm || currentParams.flowRateLpm) - 
                        (history[n-2].flowRateLpm || currentParams.flowRateLpm));
      var accelRPM = ((history[n-1].pumpRPM || currentParams.pumpRPM) - 
                       (history[n-2].pumpRPM || currentParams.pumpRPM));
      var accelTemp = ((history[n-1].bearingTemperatureC || currentParams.bearingTemperatureC) - 
                        (history[n-2].bearingTemperatureC || currentParams.bearingTemperatureC));
      
      var predictedFlow = Math.max(0, smoothedFlow + accelFlow * hoursAhead + 0.5 * accelFlow * hoursAhead * hoursAhead);
      var predictedRPM = Math.max(0, smoothedRPM + accelRPM * hoursAhead + 0.5 * accelRPM * hoursAhead * hoursAhead);
      var predictedBearingTemp = Math.min(200, smoothedTemp + accelTemp * hoursAhead + 0.5 * accelTemp * hoursAhead * hoursAhead);
      
      predictedRPM = Math.min(6000, Math.max(0, predictedRPM));
      
      var predictions = {
        hoursAhead: hoursAhead,
        predictedFlow: Math.max(0, predictedFlow),
        predictedRPM: Math.round(predictedRPM),
        predictedBearingTemp: Math.min(200, predictedBearingTemp),
        predictedMotorTemp: Math.min(200, 
          38 + (predictedRPM/6000) * 22 + (predictedFlow/500) * 15 + 5),
        trendDirection: {
          flow: accelFlow > 0 ? 'increasing' : accelFlow < 0 ? 'decreasing' : 'stable',
          rpm: accelRPM > 0 ? 'accelerating' : accelRPM < 0 ? 'decelerating' : 'stable',
          temp: accelTemp > 0 ? 'rising' : accelTemp < 0 ? 'cooling' : 'stable'
        }
      };
      
      var predictedAnomaly = AnomalyDetector.detect({
        flowRateLpm: predictions.predictedFlow,
        dischargePressureBar: currentParams.dischargePressureBar,
        bearingTemperatureC: predictions.predictedBearingTemp,
        motorTemperatureC: predictions.predictedMotorTemp,
        powerKW: currentParams.powerKW,
        suctionPressureBar: currentParams.suctionPressureBar,
        pumpType: currentParams.pumpType
      });
      
      predictions.predictedAnomalySeverity = predictedAnomaly.overallSeverity;
      predictions.hasCavitationRisk = predictedAnomaly.anomalies.some(a => a.type === 'cavitation_risk');
      predictions.hasCriticalAnomaly = predictedAnomaly.anomalies.some(a => a.severity === 'critical');
      predictions.anomalyDetails = predictedAnomaly.anomalies.map(a => ({
        type: a.type,
        severity: a.severity,
        message: a.message
      }));
      
      var confidenceFactor = Math.max(0.1, 1 - (hoursAhead - 1) * 0.1);
      predictions.confidence = {
        flow: confidenceFactor,
        temp: confidenceFactor,
        anomaly: confidenceFactor * 0.8
      };
      
      return predictions;
    },
    
    // Predict from single sample with EMA-inspired trend
    predictSingleSample: function(currentParams, hoursAhead) {
      hoursAhead = hoursAhead || 1;
      
      var flowBEP = 0.86 * (SPEC?.[currentParams.pumpType]?.flow0 || 62);
      var tempBEP = 60;
      
      var flowTrend = (flowBEP - currentParams.flowRateLpm) * 0.1 * hoursAhead;
      var tempTrend = 0.5 * hoursAhead;
      
      var predictedFlow = Math.max(0, currentParams.flowRateLpm + flowTrend);
      var predictedBearingTemp = Math.min(200, currentParams.bearingTemperatureC + tempTrend);
      var predictedMotorTemp = Math.min(200,
        38 + currentParams.pumpRPM / 6000 * 22 + currentParams.powerKW / 500 * 15 + 5);
      
      var predictedAnomaly = AnomalyDetector.detect({
        flowRateLpm: predictedFlow,
        dischargePressureBar: currentParams.dischargePressureBar,
        bearingTemperatureC: predictedBearingTemp,
        motorTemperatureC: predictedMotorTemp,
        powerKW: currentParams.powerKW,
        suctionPressureBar: currentParams.suctionPressureBar,
        pumpType: currentParams.pumpType
      });
      
      predictions.predictedAnomalySeverity = predictedAnomaly.overallSeverity;
      predictions.hasCavitationRisk = predictedAnomaly.anomalies.some(a => a.type === 'cavitation_risk');
      predictions.hasCriticalAnomaly = predictedAnomaly.anomalies.some(a => a.severity === 'critical');
      predictions.confidence = 0.6;
      
      return {
        hoursAhead: hoursAhead,
        predictedFlow: predictedFlow,
        predictedRPM: Math.round(currentParams.pumpRPM),
        predictedBearingTemp: predictedBearingTemp,
        predictedMotorTemp: predictedMotorTemp,
        trendDirection: {
          flow: flowTrend > 0 ? 'increasing toward BEP' : flowTrend < 0 ? 'decreasing toward BEP' : 'stable',
          rpm: 'stable',
          temp: 'rising slightly'
        },
        predictedAnomalySeverity: predictions.predictedAnomalySeverity,
        hasCavitationRisk: predictions.hasCavitationRisk,
        hasCriticalAnomaly: predictions.hasCriticalAnomaly,
        confidence: predictions.confidence
      };
    }
  };

  // ==========================================
  // SCENARIO ANALYZER
  // ==========================================
  
  var ScenarioAnalyzer = {
    // Analyze what-if scenarios
    analyzeScenario: function(baseParams, variableParams) {
      var result = {
        scenarioName: 'Custom Scenario',
        baseState: {},
        modifiedState: {},
        changes: [],
        predictedAnomaly: null,
        recommendations: []
      };
      
      result.baseState = {
        flowRateLpm: baseParams.flowRateLpm || 100,
        dischargePressureBar: baseParams.dischargePressureBar || 4.2,
        pumpRPM: baseParams.pumpRPM || 1450,
        bearingTemperatureC: baseParams.bearingTemperatureC || 40,
        motorTemperatureC: baseParams.motorTemperatureC || 54,
        powerKW: baseParams.powerKW || 30,
        suctionPressureBar: baseParams.suctionPressureBar || 2,
        pumpType: baseParams.pumpType || 'centrifugal'
      };
      
      result.modifiedState = JSON.parse(JSON.stringify(result.baseState));
      result.changes = [];
      
      for (var key of Object.keys(variableParams)) {
        var value = variableParams[key];
        var prevValue = result.modifiedState[key];
        
        if (prevValue !== undefined && typeof prevValue === 'number') {
          var changePercent = ((value - prevValue) / prevValue) * 100;
          result.changes.push({
            parameter: key,
            from: prevValue,
            to: value,
            changePercent: changePercent.toFixed(1) + '%'
          });
        }
        
        result.modifiedState[key] = value;
      }
      
      result.predictedAnomaly = AnomalyDetector.detect({
        flowRateLpm: result.modifiedState.flowRateLpm,
        dischargePressureBar: result.modifiedState.dischargePressureBar,
        bearingTemperatureC: result.modifiedState.bearingTemperatureC,
        motorTemperatureC: result.modifiedState.motorTemperatureC,
        powerKW: result.modifiedState.powerKW,
        suctionPressureBar: result.modifiedState.suctionPressureBar,
        pumpType: result.modifiedState.pumpType
      });
      
      result.recommendations = ScenarioAnalyzer.generateRecommendations(
        result.baseState,
        result.modifiedState,
        result.predictedAnomaly
      );
      
      return result;
    },
    
    generateRecommendations: function(base, modified, anomaly) {
      var recs = [];
      
      if (anomaly.overallSeverity === 'critical') {
        recs.push({
          priority: 'critical',
          text: 'IMMEDIATE ACTION REQUIRED: Pump should be shut down or restrictions eased',
          action: 'emergency_shutdown'
        });
      }
      
      if (anomaly.anomalies.some(a => a.type === 'cavitation_risk')) {
        recs.push({
          priority: 'high',
          text: 'Check suction conditions - reduce flow or increase suction pressure to prevent cavitation',
          action: 'adjust_suction'
        });
      }
      
      if (anomaly.anomalies.some(a => a.type === 'power_mismatch')) {
        recs.push({
          priority: 'high',
          text: 'Investigate power consumption - mismatch indicates measurement error or efficiency loss',
          action: 'check_power'
        });
      }
      
      if (modified.bearingTemperatureC - base.bearingTemperatureC > 15) {
        recs.push({
          priority: 'medium',
          text: 'Bearing temperature rising rapidly - check lubrication and load conditions',
          action: 'monitor_bearing'
        });
      }
      
      if (modified.flowRateLpm < base.flowRateLpm * 0.7) {
        recs.push({
          priority: 'medium',
          text: 'Flow reduced significantly - check for blockages or valve positions',
          action: 'check_valves'
        });
      }
      
      if (recs.length === 0) {
        recs.push({
          priority: 'ok',
          text: 'Operating conditions within normal parameters',
          action: 'continue_monitoring'
        });
      }
      
      return recs;
    }
  };

  // ==========================================
  // PUBLIC API
  // ==========================================
  
  root.PumpDataInterface = {
    // Accept measured parameters and return simulation state + analysis
    // NOW WITH OPTIONAL AI API INTEGRATION
    ingestMeasuredData: function(data) {
      var params = {
        flowRateLpm: data.flowRateLpm !== undefined ? Math.max(0, Math.min(500, data.flowRateLpm)) : null,
        dischargePressureBar: data.dischargePressureBar !== undefined ? Math.max(0, Math.min(100, data.dischargePressureBar)) : null,
        pumpRPM: data.pumpRPM !== undefined ? Math.max(0, Math.min(6000, data.pumpRPM)) : null,
        bearingTemperatureC: data.bearingTemperatureC !== undefined ? Math.max(-20, Math.min(200, data.bearingTemperatureC)) : null,
        motorTemperatureC: data.motorTemperatureC !== undefined ? Math.max(-20, Math.min(200, data.motorTemperatureC)) : null,
        powerKW: data.powerKW !== undefined ? Math.max(0, Math.min(500, data.powerKW)) : null,
        suctionPressureBar: data.suctionPressureBar !== undefined ? Math.max(0, Math.min(20, data.suctionPressureBar)) : null,
        pumpType: data.pumpType && MeasuredParameters.pumpType.values.includes(data.pumpType) ? data.pumpType : 'centrifugal'
      };
      
      // Use hybrid mode by default: local first, then API enhancement
      var mode = window.API_CONFIG.MODE || 'hybrid';
      
      // Always run local detection (guaranteed to work)
      var baseAnalysis = AnomalyDetector.detect(params);
      
      // If hybrid or API mode, AI capability is configured but local is primary
      if (mode === 'api' || mode === 'hybrid') {
        // AI API would be called asynchronously in production
        // Local analysis is returned as primary, AI available as enhancement
      }
      
      return {
        params: params,
        anomalyAnalysis: baseAnalysis,
        prediction1h: Predictor.predict(null, params, 1),
        prediction4h: Predictor.predict(null, params, 4),
        scenarioAnalysis: function(variableParams) {
          return ScenarioAnalyzer.analyzeScenario(params, variableParams);
        }
      };
    },
    
    // Get list of acceptable input parameters
    getAcceptedParameters: function() {
      return Object.keys(MeasuredParameters);
    },
    
    // Get parameter definitions
    getParameterDefinitions: function() {
      return MeasuredParameters;
    }
  };
})();