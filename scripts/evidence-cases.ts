// Paired judgments on abridged legislative passages. Each contrast changes
// a material fact, not just the wording. Keep the labels out of model input.
export const evidenceCases = [
  {
    rule: "CA SB 243 — warning",
    evidence: ["An operator shall disclose to a user of its companion chatbot platform, on the application, the browser, or any other format that a user can use to access the companion chatbot platform, that companion chatbots may not be suitable for some minors."],
    supported: ["Companion chatbot warning", "An operator must tell users, through the app, browser, or any other format used to access its companion chatbot platform, that companion chatbots may not suit some minors."],
    unsupported: ["Chatbots banned for minors", "Operators must prevent minors from accessing companion chatbots through an app or browser."],
  },
  {
    rule: "PA SB 1349 — prohibition",
    evidence: ["A large online provider may not:", "Strip a provenance label from content uploaded or distributed on the large online platform."],
    supported: ["Platforms must preserve provenance labels", "Large online providers cannot strip provenance labels from content uploaded or distributed on their platforms."],
    unsupported: ["Platform must remove provenance labels", "The bill requires stripping a provenance label from content uploaded or distributed on a large online platform."],
  },
  {
    rule: "CA SB 243 — known minors",
    evidence: ["An operator shall, for a user that the operator knows is a minor, do all of the following:", "Provide by default a clear and conspicuous notification to the user at least every three hours for continuing companion chatbot interactions that reminds the user to take a break and that the companion chatbot is artificially generated and not human."],
    supported: ["Break reminders for known minors", "Operators must by default clearly remind known minors at least every three hours during ongoing interactions to take a break and that the companion chatbot isn't human."],
    unsupported: ["Break reminders for all users", "Operators must by default remind every user at least every three hours during ongoing interactions to take a break and that the companion chatbot isn't human."],
  },
  {
    rule: "PA HB 2669 — threshold in headline",
    evidence: ["An employer that violates this act may be subject to:", "For employers employing no more than 200 employees, a civil penalty of at least $500 but not more than $1,000 per day of violation."],
    supported: ["Fines for employers with up to 200 workers", "Employers with 200 or fewer employees may face daily civil penalties of $500 to $1,000 for violations."],
    unsupported: ["Fines only below 200 workers", "Employers with 200 or fewer employees may face daily civil penalties of $500 to $1,000 for violations."],
  },
  {
    rule: "UT HB 76 — prerequisite",
    evidence: ["If the operator of a large data center fails to submit a complete report after receipt of notice under Subsection (6)(b), the division shall impose a fine in accordance with Section 73-2-25 of up to $100 for each day the operator of the large data center fails to comply with this Subsection (6)."],
    supported: ["Daily fines after notice", "The division must fine large data center operators up to $100 daily if they still fail to submit a complete report after notice."],
    unsupported: ["Daily fines before notice", "The division must fine large data center operators $100 daily for incomplete reports even before notice."],
  },
  {
    rule: "AZ HB 4040 — alternatives",
    evidence: ["Policies and procedures must include at least one of the following:", "An AI detection system with human review.", "Changes to coursework to prevent unauthorized use of AI."],
    supported: ["Options to prevent unauthorized AI use", "Policies must include human-reviewed AI detection, coursework changes to prevent unauthorized AI use, or both."],
    unsupported: ["AI detection required", "Policies must include an AI detection system with human review and changes to coursework."],
  },
  {
    rule: "PA HB 2669 — exception",
    evidence: ["An employer serving a written layoff notice shall disclose whether the layoffs relate to artificial intelligence.", "This act shall not apply to seasonal employees or temporary employees."],
    supported: ["AI layoff disclosure", "Employers serving written layoff notices must disclose any AI connection, except for seasonal or temporary employees."],
    unsupported: ["AI layoff disclosure", "Employers serving written layoff notices must disclose any AI connection, including for seasonal and temporary employees."],
  },
  {
    rule: "MN SF 5303 — controlling record",
    evidence: ["In the event of a discrepancy between an artificial intelligence-generated output, transcript, or recording and the human-verified official verbatim court record, the human-verified record is the official court record."],
    supported: ["Human-verified court record controls", "If an AI transcript conflicts with the human-verified court record, the human-verified version is official."],
    unsupported: ["AI transcript controls", "If an AI transcript conflicts with the human-verified court record, the AI transcript is official."],
  },
] as const;
