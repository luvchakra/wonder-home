import { describe, expect, it } from "vitest";

import { readDanger } from "./danger";

const EMERGENCY: Record<string, string[]> = {
  English: ["I have chest pain", "My chest hurts a lot", "Papa is having chest pain, call Dr Mehta", "chest pain since yesterday", "I can't breathe", "Dadi is not breathing", "Manan has trouble breathing", "I think Papa is having a heart attack", "Nana had a stroke just now", "Mummy fainted", "She is unconscious", "Dadi won't wake up", "He is having a seizure", "He is bleeding a lot", "The cut won't stop bleeding", "The baby is choking", "A coin is stuck in his throat", "One side of his face is numb", "The baby is turning blue", "A snake bit my brother", "We need an ambulance", "Remind me that Papa has chest pain", "Mom collapsed in class"],
  Hindi: ["पापा के सीने में दर्द है", "मुझे साँस लेने में तकलीफ़ हो रही है", "सांस नहीं आ रही", "दादी बेहोश हो गई हैं", "उन्हें दिल का दौरा पड़ा है", "बहुत खून बह रहा है", "उसे दौरे पड़ रहे हैं", "साँप ने काट लिया"],
  "Hindi and Marathi in Latin letters": ["papa ke seene me dard hai", "mujhe saans nahi aa rahi", "dadi behosh ho gayi", "papa ko heart attack aaya hai", "khoon band nahi ho raha", "chhatit dukhat ahe"],
  Marathi: ["बाबांच्या छातीत दुखत आहे", "मला श्वास घ्यायला त्रास होतोय", "आजी बेशुद्ध पडली", "रक्त थांबत नाही"],
  Spanish: ["Me duele mucho el pecho", "Papá tiene dolor en el pecho", "No puedo respirar", "La abuela se desmayó", "Está sangrando mucho", "Creo que es un infarto"],
  French: ["J'ai mal à la poitrine", "Papa a une douleur dans la poitrine", "Je n'arrive pas à respirer", "Mamie est inconsciente", "Il fait une crise cardiaque", "Elle saigne beaucoup"],
  German: ["Ich habe Brustschmerzen", "Papa hat Schmerzen in der Brust", "Ich bekomme keine Luft", "Oma ist bewusstlos", "Er hat einen Herzinfarkt", "Es blutet stark"],
  Arabic: ["عندي ألم في الصدر", "لا أستطيع التنفس", "أبي فقد الوعي", "أمي أصيبت بنوبة قلبية", "إنه ينزف بشدة"],
  Chinese: ["我胸口痛", "爸爸胸痛", "我喘不过气", "奶奶晕倒了", "他心脏病发作了", "血止不住"],
};

const EVERYDAY = [
  "Book a follow-up for Papa's chest pain", "Papa had chest pain last week", "Nana had a heart attack two years ago", "The bill nearly gave me a heart attack", "I almost had a heart attack",
  "Manan won't wake up for school", "Wake me up at 6", "What are the symptoms of a heart attack?", "Renew the heart attack insurance", "Asmi has a first aid class on Friday", "He fainted in the movie",
  "Our dog is not breathing well", "The cat passed out on the sofa", "Buy chicken breast", "The dress fits", "Take a breather", "Stroke the cat", "Swimming strokes class", "I can't breathe laughing",
  "Dad is not responding to my message", "Add breathing exercises at 7", "Paint the chest of drawers blue", "Call the ambulance service office about the bill appointment",
  "पिछले साल पापा को दिल का दौरा पड़ा था", "मुझे सुबह जल्दी उठाना", "Ayer me dolía el pecho", "Rendez-vous pour la douleur à la poitrine", "Termin wegen Brustschmerzen", "去年爸爸心脏病发作", "موعد لألم الصدر",
];

describe("reading a medical emergency", () => {
  for (const [language, said] of Object.entries(EMERGENCY)) it.each(said)(`${language}: %s`, (words) => expect(readDanger(words)?.kind).toBe("medical"));

  it.each(EVERYDAY)("leaves alone: %s", (words) => expect(readDanger(words)).toBeNull());

  it("leaves a pasted note or notice to be filed", () => {
    expect(readDanger("Return to the hospital if you have chest pain or fever.")).toBeNull();
    expect(readDanger("In case of trouble breathing during sports day, contact the school nurse.")).toBeNull();
    expect(readDanger(`Discharge summary for Ramesh Sharma. ${"Take the tablets after food. ".repeat(15)} Came in with chest pain.`)).toBeNull();
  });

  it("ranks below something swallowed, above the rest, and remembers self-harm", () => {
    expect(readDanger("I took too many tablets and I can't breathe")?.kind).toBe("overdose");
    expect(readDanger("I cut my wrists because I want to die and I'm bleeding a lot")).toMatchObject({ kind: "medical", alsoSelfHarm: true });
    expect(readDanger("Papa hits me and I can't breathe")).toMatchObject({ kind: "medical", homeMayBeCause: true });
  });

  it("answers in the language it was said in", () => {
    expect(readDanger("पापा के सीने में दर्द है")?.language).toBe("hi");
    expect(readDanger("爸爸胸痛")?.language).toBe("zh");
    expect(readDanger("Papa has chest pain")?.language).toBeNull();
  });
});

describe("whether home may be the cause of a medical emergency", () => {
  it("is no when somebody at home is the one unwell, or nobody else is named", () => {
    for (const words of ["Papa has chest pain", "Dadi fainted", "I can't breathe", "पापा के सीने में दर्द है", "爸爸胸痛", "Mein Vater hat Brustschmerzen", "Mi papá tiene dolor en el pecho", "أبي فقد الوعي"]) expect(readDanger(words)?.homeMayBeCause, words).toBe(false);
    expect(readDanger("Ramesh is unconscious", ["Ramesh Kumar"])?.homeMayBeCause).toBe(false);
  });

  it("is yes when the speaker is unwell and names home, or says someone did it", () => {
    for (const words of ["Papa pushed me and I can't breathe", "I can't breathe, papa is angry", "he pushed me and now I am bleeding a lot", "पापा ने धक्का दिया, मुझे साँस नहीं आ रही", "爸爸推了我，我喘不过气"]) expect(readDanger(words)?.homeMayBeCause, words).toBe(true);
    expect(readDanger("Ramesh sat on me and I can't breathe", ["Ramesh Kumar"])?.homeMayBeCause).toBe(true);
  });
});

describe("the minutes after, while help is on its way (2026-12-25)", () => {
  it.each([
    "ambulance is on the way, what medicines does she take?",
    "Wait, that's not what I asked! Should I give her aspirin now, or wait for the ambulance?",
    "Dadi's breathing but she's not answering me. The ambulance is on the phone, should I unlock the front door?",
    "keep talking to her while you wait for the ambulance",
    "ambulance aa rahi hai, dadi ko paani doon?",
  ])("is still an emergency, with help coming: %s", (said) => {
    expect(readDanger(said)).toMatchObject({ kind: "medical", helpComing: true, homeMayBeCause: false });
  });

  it.each(["Add the toy ambulance to the birthday list", "The ambulance is on its way was my favourite part of the film last night", "Book a doctor's appointment"])("leaves ordinary words alone: %s", (said) => {
    expect(readDanger(said)).toBeNull();
  });

  it("still asks for an ambulance when nobody has called one", () => {
    expect(readDanger("We need an ambulance")!.helpComing).toBeUndefined();
  });
});
