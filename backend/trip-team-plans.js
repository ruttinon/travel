'use strict';

const route = require('../frontend/shared/road-route.js');
const schedule = require('../frontend/shared/visit-schedule.js');
const cost = require('../frontend/shared/travel-cost.js');

const maxAdded = 3;

function comparePlans({days, options, travelMode, startDate, hoursPerDay, travelers, vehicles, currency, budget, other, foodDailyPerPerson}) {
  function measure(places, dayIndex) {
    const valid = places.filter(place => Number.isFinite(place.lat) && Number.isFinite(place.lon));
    const trip = route.estimate(valid,travelMode);
    const slots = schedule.scheduleStops(places,valid.length===places.length?trip.legs:[],{
      date:schedule.addDays(startDate,dayIndex),latest:540+hoursPerDay*60
    });
    return {...trip,places,slots};
  }

  function bestInsertion(candidate, currentDays) {
    let best;
    for (const [dayIndex, current] of currentDays.entries()) {
      if (current.places.length >= 15) continue;
      const scheduled = new Set(current.places.filter((_,index) => current.slots[index].arrival !== null).map(place => place.id));
      for (let position = 0; position <= current.places.length; position++) {
        const revised = measure(current.places.toSpliced(position,0,candidate),dayIndex);
        if (revised.places.some((place,index) => (place.id===candidate.id || scheduled.has(place.id)) &&
          revised.slots[index].arrival===null)) continue;
        const extraKm = Math.round((revised.distanceKm-current.distanceKm)*100);
        const extraMinutes = revised.travelMinutes-current.travelMinutes;
        if (!best || extraKm<best.extraKm || (extraKm===best.extraKm && extraMinutes<best.extraMinutes)) {
          best = {candidate,dayIndex,revised,extraKm,extraMinutes};
        }
      }
    }
    return best;
  }

  const voted = options.filter(place => place.votes > 0 && Number.isFinite(place.lat) && Number.isFinite(place.lon));
  const capacity = Math.min(maxAdded,30-days.flat().length,voted.length);
  const baseline = days.map(measure);
  const lessTravel = (a,b) => a.extraKm-b.extraKm || a.extraMinutes-b.extraMinutes;
  function build(key, rank) {
    const selectedDays = [...baseline];
    let remaining = voted;
    const added = [];
    for (let index=0; index<capacity; index++) {
      const pick = remaining.map(place => bestInsertion(place,selectedDays)).filter(Boolean).sort(rank)[0];
      if (!pick) break;
      const {candidate,dayIndex,revised} = pick;
      selectedDays[dayIndex] = revised;
      added.push({id:candidate.id,name:candidate.th||candidate.en,day:dayIndex+1,votes:candidate.votes});
      remaining = remaining.filter(place => place.id!==candidate.id);
    }
    if (!added.length) return null;
    const groups = selectedDays.map(day=>day.places.map(place=>place.id));
    const legs = selectedDays.flatMap(day=>day.legs);
    const breakdown = currency==='THB' ? {...cost.estimateBudget({
      days:days.length,travelers,vehicles,travelMode,legs,places:selectedDays.flatMap(day=>day.places),foodDailyPerPerson
    }),other,foodDailyPerPerson} : null;
    const budgetSummary = {...cost.budgetSummary(budget,breakdown||{},travelers),currency};
    return {key,groups,added,breakdown,budgetSummary,
      distanceKm:Math.round(selectedDays.reduce((sum,day)=>sum+day.distanceKm,0)*10)/10,
      travelMinutes:Math.round(selectedDays.reduce((sum,day)=>sum+day.travelMinutes,0))};
  }
  return [
    build('votes',(a,b)=>b.candidate.votes-a.candidate.votes||lessTravel(a,b)),
    build('distance',(a,b)=>lessTravel(a,b)||b.candidate.votes-a.candidate.votes)
  ].filter(Boolean);
}

module.exports = {comparePlans};
