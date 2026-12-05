// Shared by the store screenshots and the walkthrough.
// The test form, dressed as a funder's portal might be. The fields and their behaviour are the
// test's own, so what the screenshots show is what the tests check.
export const LOOK = `
  body { margin: 0; font: 15px/1.5 system-ui, sans-serif; color: #1f2933; background: #f4f6f8 }
  body::before { content: 'Example Foundation · Small Grants 2027'; display: block; padding: 18px 32px;
    background: #23395d; color: #fff; font-weight: 600; font-size: 17px }
  #counter { margin: 24px 32px 0; color: #52606d; font-size: 13px; text-transform: uppercase; letter-spacing: .04em }
  form { margin: 8px 32px 32px; padding: 24px 28px; background: #fff; border: 1px solid #d9e2ec; border-radius: 8px }
  h2 { margin: 0 0 16px; font-size: 20px }
  .form-group { margin-bottom: 18px }
  .form-group > label, .form-group > span:first-child { display: block; font-weight: 600; margin-bottom: 6px }
  input:not([type]), select, .editor { width: 100%; box-sizing: border-box; padding: 8px 10px; border: 1px solid #bcccdc;
    border-radius: 6px; font: inherit; background: #fff }
  .editor { min-height: 90px }
  iframe { width: 100%; height: 110px; border: 1px solid #bcccdc; border-radius: 6px; background: #fff }
  small { color: #52606d }
  .radio { padding: 6px 14px; border-radius: 6px; border-color: #bcccdc; margin-right: 6px }
  .radio[aria-checked="true"] { background: #e0ecff; border-color: #2f6fde }
  button { padding: 8px 18px; border-radius: 6px; border: 1px solid #23395d; background: #23395d; color: #fff; font: inherit }
  button:disabled { opacity: .45 }
  #back { background: #fff; color: #23395d }
  [data-anw-filled] { outline-offset: 2px }
`
export const ANSWERS = {
  'Organisation name': { text: 'Example Water Trust' },
  'Project summary': {
    text: 'We will bring safe drinking water to four villages in the Volta Region, working with the village water committees on two new boreholes and the repair of three existing ones.',
  },
  'Work plan': { text: 'Months 1–3: surveys and committee training. Months 4–9: drilling and repairs. Months 10–12: handover.' },
}
