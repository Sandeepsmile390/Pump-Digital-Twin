/* === ENHANCED PHYSICS SIMULATION ===
    Proper affinity laws, wear integration, and physics-based diagnostics.
    brief §4: Affinity laws (Q ∝ N, H ∝ N²), wear modeling, physics validation.
*/

(function (root) {
  'use strict';

  // Pump specifications with affinity law coefficients
  var PUMP_SPECS = {
    centrifugal: {
      id: 'centrifugal',
      name: 'Centrifugal Pump',
      flow0: 62,      // L/min design flow at N=1, H=1
      head0: 4.2,     // m head at N=1, H=1
      eff0: 0.74,     // Best efficiency point
      rpm0: 2900,     // Design rpm at N=1
      impellerDia: 150, // mm
      type: 'centrifugal',
      // Affinity law exponents
      exponents: { flow: 1.0, head: 2.0, power: 3.0 }
    },
    piston: {
      id: 'piston',
      name: 'Triplex Piston Pump',
      flow0: 38,
      head0: 7.5,
      eff0: 0.81,
      rpm0: 480,
      impellerDia: 120,
      type: 'piston',
      exponents: { flow: 1.0, head: 2.0, power: 3.0 }
    },
    gear: {
      id: 'gear',
      name: 'External Gear Pump',
      flow0: 44,
      head0: 5.8,
      eff0: 0.77,
      rpm0: 1150,
      impellerDia: 100,
      type: 'gear',
      exponents: { flow: 1.0, head: 2.0, power: 3.0 }
    }
  };

  // Physical constants
  var PHYSICS_CONSTANTS = {
    gravity: 9.81,
    densityWater: 1000,       // kg/m³
    pressureUnit: 1e5,        // bar to Pa
    flowUnitConv: 1/60000,  // L/min to m³/s
    tempOffset: 273.15        // °C to Kelvin
  };

  // Wear progression model
  var WearModel = {
    // Base wear rate per hour (normal operation)
    baseRate: 0.0002,
    
    // Overload multiplier factors
    overloadFactor: function(speedFrac) {
      return speedFrac > 0.9 ? Math.pow((speedFrac - 0.85) * 10 + 1, 1.5) : 1;
    },
    
    // Restriction factor - throttling accelerates wear
    restrictionFactor: function(restrictionPct) {
      return Math.pow(restrictionPct, 1.8) * 0.02;
    },
    
    // Temperature acceleration
    tempFactor: function(tempC) {
      return tempC > 80 ? Math.pow((tempC - 75) / 10 + 1, 0.8) : 1;
    },
    
    // Combined wear rate
    computeRate: function(wear, speedFrac, restrictionPct, tempC) {
      var overload = this.overloadFactor(speedFrac);
      var restriction = this.restrictionFactor(restrictionPct);
      var temperature = this.tempFactor(tempC);
      var rate = (this.baseRate * overload * restriction * temperature) / 1000;
      return Math.min(0.01, rate); // Cap at 1% per hour
    }
  };

  // Affinity law calculations
  var AffinityLaws = {
    // Flow: Q2 = Q1 * (N2/N1)
    flow: function(q1, n1, n2) {
      return q1 * (n2 / n1);
    },
    
    // Head: H2 = H1 * (N2/N1)²
    head: function(h1, n1, n2) {
      return h1 * Math.pow(n2 / n1, 2);
    },
    
    // Power: P2 = P1 * (N2/N1)³
    power: function(p1, n1, n2) {
      return p1 * Math.pow(n2 / n1, 3);
    },
    
    // Efficiency at off-design point
    efficiency: function(eff0, qDesign, qActual) {
      var qRel = Math.max(0.01, qActual / qDesign);
      // Best efficiency point around 86% design flow
      var peak = Math.exp(-Math.pow((qRel - 0.86) / 0.62, 2));
      return Math.max(0, Math.min(1, eff0 * peak));
    }
  };

  // Cavitation detection
  var CavitationDetector = {
    // Net Positive Suction Head required
    npshRequired: function(flow, rpm, impellerDia) {
      // Empirical correlation for centrifugal pumps
      var v = flow / (Math.PI * Math.pow(impellerDia / 2000, 2)); // m/s
      return 0.5 + 0.002 * v * rpm / 1000;
    },
    
    // NPS Available from system
    npsa: function(suctionPressureKpa, fluidTempC) {
      var pAbs = suctionPressureKpa + 101.325; // Convert to kPa absolute
      var pVapor = 0.7 + 0.04 * fluidTempC;   // Approximate vapor pressure kPa
      return pAbs - pVapor;
    },
    
    // Check for cavitation risk
    checkCavitation: function(flow, rpm, suctionKpa, tempC, impellerDia) {
      var npshReq = this.npshRequired(flow, rpm, impellerDia);
      var npsa = this.npsa(suctionKpa, tempC);
      var margin = npsa - npshReq;
      
      return {
        risk: margin < 0 ? 'high' : margin < 1 ? 'moderate' : 'low',
        npshRequired: npshReq,
        npsAvailable: npsa,
        margin: margin,
        willCavitate: margin < 0
      };
    }
  };

  // Bearing temperature model
  var BearingTempModel = {
    // Calculate bearing temperature from operating conditions
    calculate: function(speedFrac, restrictionPct, flowLpm, ambientC) {
      // Baseline bearing temperature
      var baseTemp = 40 + 15 * speedFrac + 10 * Math.max(0, restrictionPct - 0.5);
      
      // Flow-dependent cooling
      var coolingEffect = flowLpm > 0 ? 5 * Math.log10(flowLpm / 30 + 1) : 0;
      
      // Final temperature
      var temp = baseTemp - coolingEffect + ambientC;
      
      return Math.max(15, Math.min(120, temp));
    }
  };

  // Main physics engine
  function PhysicsEngine() {
    this.wear = 0;         // Accumulated wear 0..1
    this.wearRate = 0;     // Current wear rate per hour
    this.operatingHistory = []; // Recent operating states
    this.maxHistory = 60;  // Keep 60 samples for trend analysis
  }

  PhysicsEngine.prototype = {
    // Initialize with pump type
    init: function(pumpType) {
      var spec = PUMP_SPECS[pumpType] || PUMP_SPECS.centrifugal;
      this.spec = spec;
      this.wear = 0;
      this.operatingHistory = [];
      return this;
    },
    
    // Update physics state with new operating conditions
    update: function(speedPct, restrictionPct, wearDelta, dtHours, pumpType) {
      var speedFrac = Math.max(0, Math.min(speedPct / 100, 1.2)); // 0..1.2
      var restriction = Math.max(0, Math.min(restrictionPct / 100, 1));
      
      // Get physics results from base engine
      var results = this._solvePhysics(speedFrac, restriction, this.wear, pumpType);
      
      // Compute wear increment
      var wearRate = WearModel.computeRate(
        this.wear,
        speedFrac,
        restriction,
        results.temp
      );
      
      var wearIncrement = wearRate * (dtHours || 0.1); // dt in hours
      this.wear = Math.min(1, this.wear + wearIncrement);
      
      // Record operating state for trend analysis
      this.operatingHistory.push({
        speed: speedFrac,
        restriction: restriction,
        wear: this.wear,
        temp: results.temp,
        flow: results.flow,
        timestamp: Date.now()
      });
      
      // Keep history bounded
      if (this.operatingHistory.length > this.maxHistory) {
        this.operatingHistory.shift();
      }
      
      // Update wear rate for UI
      this.wearRate = wearRate;
      
      // Return enhanced results
      return {
        ...results,
        wear: this.wear,
        wearRate: this.wearRate,
        health: Math.max(0, 100 - this.wear * 100),
        cavitationRisk: CavitationDetector.checkCavitation(
          results.flow,
          results.rpm,
          results.suctionKpa,
          results.temp,
          this.spec?.impellerDia || 150
        )
      };
    },
    
    // Core physics calculation
    _solvePhysics: function(speedFrac, restriction, wear, pumpType) {
      var c = this.spec;
      
      // Affinity laws flow: Q ~ N
      var qNoRestrict = c.flow0 * speedFrac;
      
      // Affinity laws head: H ~ N²
      var hNoRestrict = c.head0 * Math.pow(speedFrac, 2);
      
      // Throttling: flow reduces with restriction
      var flow = qNoRestrict * (1 - restriction * 0.82) * (1 - wear * 0.18);
      
      // Pressure with restriction curve
      var pressure = hNoRestrict * Math.pow(restriction, 0.62) + c.head0 * 0.5 * (1 - restriction) * 0.25;
      pressure *= (1 - wear * 0.12);
      
      // Efficiency calculation
      var qRel = qNoRestrict > 0 ? flow / qNoRestrict : 0;
      var peak = Math.exp(-Math.pow((qRel - 0.86) / 0.62, 2));
      var eff = c.eff0 * peak * (0.94 + 0.06 * Math.min(speedFrac * 1.6, 1)) * (1 - wear * 0.26);
      eff = Math.max(0, Math.min(1, eff));
      
      // Shaft speed
      var rpm = c.rpm0 * speedFrac;
      
      // Bearing temperature
      var temp = BearingTempModel.calculate(speedFrac, restriction * 100, flow, 22);
      
      // Motor temperature (rough approximation)
      var motorTemp = temp + 14 + 8 * speedFrac;
      
      // Current draw (simplified)
      var current = (30 + 62 * speedFrac) * (1 + wear * 0.09);
      
      // Hydraulic power in kW
      var power = (pressure * 1e5 * (flow / 60000)) / 1000;
      
      // Health index
      var health = Math.max(0, 100 - wear * 100);
      
      // Anomaly score based on deviation from ideal
      var anomaly = Math.min(1,
        restriction * 0.55 +
        Math.max(0, speedFrac - 0.85) * 1.1 +
        wear * 0.45 +
        (speedFrac > 0.02 && eff < 0.32 ? 0.2 : 0)
      );
      
      // Suction pressure (derived)
      var suctionKpa = 150 + speedFrac * 40;
      
      // Head loss from restriction
      var headLoss = hNoRestrict * (1 - Math.pow(restriction, 0.62));
      
      return {
        flow: flow,
        pressure: pressure,
        eff: eff,
        rpm: Math.round(rpm),
        temp: Math.round(temp * 10) / 10,
        motorTemp: Math.round(motorTemp * 10) / 10,
        current: Math.round(current * 100) / 100,
        power: Math.round(power * 100) / 100,
        health: Math.round(health * 100) / 100,
        anomaly: Math.round(anomaly * 100) / 100,
        suctionKpa: Math.round(suctionKpa * 10) / 10,
        headLoss: Math.round(headLoss * 100) / 100
      };
    },
    
    // Get wear projection - remaining life
    projectRUL: function(currentWear, wearRatePerHour) {
      if (wearRatePerHour <= 0) return null;
      var remainingWear = 1 - currentWear;
      var hoursToLimit = remainingWear / wearRatePerHour;
      return {
        hours: Math.max(0, hoursToLimit),
        wearFraction: currentWear + wearRatePerHour * hoursToLimit,
        confidence: wearRatePerHour > 0.001 ? 0.85 : 0.6
      };
    },
    
    // Get maintenance recommendation
    getRecommendation: function(wear, anomaly, currentRate) {
      if (wear >= 1) {
        return { action: 'replace', urgency: 'critical', message: 'Bearing replacement required immediately.' };
      }
      if (anomaly >= 0.7) {
        return { action: 'inspect', urgency: 'high', message: 'Schedule inspection within 24 hours.' };
      }
      if (wear > 0.5) {
        return { action: 'reduce_load', urgency: 'medium', message: 'Reduce load by 20% to slow wear progression.' };
      }
      if (currentRate > 0.001) {
        return { action: 'continue', urgency: 'low', message: 'Monitor closely - wear rate is elevated.' };
      }
      return { action: 'continue', urgency: 'none', message: 'Operating normally. Continue routine monitoring.' };
    }
  };

  var Physics = { Engine: PhysicsEngine, Specs: PUMP_SPECS, AffinityLaws, CavitationDetector, BearingTempModel, WearModel };
  
  if (typeof module !== 'undefined' && module.exports) module.exports = Physics;
  root.PumpPhysics = Physics;
})(this);
