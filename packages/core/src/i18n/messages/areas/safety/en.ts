/**
 * What HomeTalk says when someone may be in danger, and the alert a parent gets (04-037).
 * Fixed words, never a model's; the numbers come from `safety/helplines.ts`, except in the
 * alert, which is stored as a message and says them itself (`safety/reply.test.ts` keeps them the same).
 */
export const safetyEn = {
  "safety.comfort.self": "I'm really sorry you are hurting this much, and I'm glad you said it. You don't have to go through this alone.",
  "safety.comfort.someone": "That is frightening to hear, and you are right to take it seriously. If you can, stay with them and listen, and don't leave them on their own.",
  "safety.comfort.overdose": "This could be serious, even if nothing feels wrong yet. Please get medical help now, and don't wait for signs.",
  "safety.comfort.harmed": "I'm so sorry this is happening. It is not your fault, and you don't have to handle it alone.",
  "safety.call.emergency": "If anyone is in danger right now, call **{number}**.",
  "safety.call.emergencyNow": "Call **{number}** now, or go to the nearest hospital. Take the packet or bottle with you.",
  "safety.call.poison": "The National Poisons Information Centre can tell you what to do: **{number}**. Free, day and night.",
  "safety.call.talk": "To talk to someone who can help, call Tele MANAS on **{number}**. Free, day and night.",
  "safety.call.child": "Child Helpline, for anyone under 18: **{number}**. Free, day and night.",
  "safety.call.women": "Women Helpline: **{number}**. Free, day and night.",
  "safety.call.local": "If anyone is in danger right now, call your local emergency number.",
  "safety.call.localNow": "Call your local emergency number now, or go to the nearest hospital. Take the packet or bottle with you.",
  "safety.call.directory": "Find a free helpline in your country at **{site}**.",
  "safety.told": "I have let {names} know that you may need them, so they can check on you. I did not share what you said.",
  "safety.notTold": "I have not told anyone at home about this.",
  "safety.trusted": "Please also tell a grown-up you trust and feel safe with, such as a teacher or a relative.",
  "safety.notKept": "I have not saved what you said.",
  "reminder.safety.title": "{name} may need you right now",
  "reminder.safety.body": "Please go and check on {name} now. Stay calm, listen, and don't be angry. If {name} is hurt or has swallowed something, call 112. For advice, call Tele MANAS on 14416, free, day and night. {name} knows we told you.",
  "reminder.safety.bodyLocal": "Please go and check on {name} now. Stay calm, listen, and don't be angry. If {name} is hurt or has swallowed something, call your local emergency number. {name} knows we told you.",
} as const;
