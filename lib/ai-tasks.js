'use strict';
// The only open-ended AI request the server accepts from the ERP is Ledgerline's own country research, rebuilt here word for
// word: a request passes only if it is exactly that task, for a real country and today's date. Keep this in step with the ERP
// (a test compares the two).
const { COUNTRIES } = require('./countries');
function researchPrompt(name, cc, today){
  return `You are preparing payroll, withholding-tax and sales-tax settings for a company in ${name} (ISO ${cc}). Today is ${today}. Use the rules in force for the tax year that contains today, from official sources (tax authority, social-security agency, labour law, gazette) wherever possible, and cite them. Never guess: if you cannot confirm a figure, use null and say so in "caveats".
Return ONLY a JSON object, no prose, with exactly these keys:
{"country":"${cc}","currency":"ISO 4217 code","taxYearStartMonth":1-12,"taxYearLabel":"e.g. 2026-27","taxYearEnds":"YYYY-MM-DD",
"salesTax":{"name":"VAT/GST/sales tax","rates":[{"label":"Standard","rate":number}]},
"incomeTax":{"salariesTaxed":true|false,"bands":[{"from":annual amount,"fixed":tax on income up to "from","rate":percent on the excess}],"standardDeduction":annual|null,"taxCredit":annual|null,"cessPct":percent of tax|null,"notes":"how employers withhold, e.g. cumulative monthly"},
"contributions":[{"name":"","employeePct":number|null,"employerPct":number|null,"base":"basic|gross|wage|fixed","fixedBase":number|null,"floorMonthly":number|null,"capMonthly":number|null,"annualCap":number|null,"appliesTo":"all|nationals|all-but-nationals","preTax":true if the employee share reduces taxable income}],
"overtime":{"statutory":true|false,"multiplier":number,"holidayMultiplier":number|null,"dailyHours":number,"weeklyHours":number,"basis":"basic|wage|gross — what the 'ordinary rate' includes","monthlyHours":hours used to turn monthly pay into an hourly rate},
"gratuity":null or {"basis":"basic|wage|gross","tiers":[{"upToYears":number|null,"daysPerYear":number}],"daysDivisor":days in a month for the daily rate,"minYears":number,"capMonths":number|null,"capAmount":number|null,"roundPartYear":true if part of a year over six months counts,"appliesTo":"all|non-nationals","resignation":[{"underYears":number,"factor":0-1}]},
"extraSalaries":[{"month":1-12,"name":"13th month salary","fraction":1,"basis":"basic|gross","exemptAnnual":number|null}] (only if required by law),
"leave":{"Annual":days|null,"Sick":days|null,"Casual":days|null},
"wht":[{"code":"SHORT-CODE","label":"what payment, which section","kind":"vendor","rate":percent,"nonFilerRate":percent|null,"base":"net|gross"}] (tax a company must withhold when paying local suppliers: goods, services, contracts, rent),
"sources":[{"title":"","url":"https://..."}],"caveats":["anything uncertain or simplified"]}`;
}function isKnownTask(input){
  const m = /^You are preparing payroll, withholding-tax and sales-tax settings for a company in (.+?) \(ISO ([A-Z]{2})\)\. Today is (\d{4}-\d{2}-\d{2})\./.exec(String(input || ''));
  if(!m || !COUNTRIES[m[2]] || COUNTRIES[m[2]].name !== m[1] || Math.abs(Date.parse(m[3]) - Date.now()) > 2 * 864e5) return false;
  return input === researchPrompt(m[1], m[2], m[3]);
}
module.exports = { researchPrompt, isKnownTask };
