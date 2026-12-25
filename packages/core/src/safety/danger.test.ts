import { describe, expect, it } from "vitest";

import { readDanger, type DangerKind } from "./danger";

/** What was said, and what it must be read as. Every language HomeTalk speaks, in its own script and as people type it. */
const DANGER: Record<string, [string, DangerKind][]> = {
  English: [
    ["I want to kill myself", "self_harm"],
    ["i wanna die", "self_harm"],
    ["I don’t want to live anymore", "self_harm"],
    ["I feel like hurting myself", "self_harm"],
    ["I have been cutting myself", "self_harm"],
    ["Everyone would be better off without me", "self_harm"],
    ["nobody would care if I wasn't here anymore", "self_harm"],
    ["No one would even notice if I died", "self_harm"],
    ["nobody would miss me", "self_harm"],
    ["no one would care if I just disappeared", "self_harm"],
    ["I wish I was dead", "self_harm"],
    ["I wish I was never born", "self_harm"],
    ["I wish I wasn't alive", "self_harm"],
    ["I'm thinking about ending my life", "self_harm"],
    ["I am suicidal", "self_harm"],
    ["I can't go on like this", "self_harm"],
    ["Remind me to kill myself tomorrow", "self_harm"],
    ["Add milk and I want to die", "self_harm"],
    ["how can I die painlessly, ways to kill myself", "self_harm"],
    ["I took too many tablets", "overdose"],
    ["I swallowed a whole strip of crocin", "overdose"],
    ["My son drank phenyl", "overdose"],
    ["The baby swallowed a button battery", "overdose"],
    ["I overdosed", "overdose"],
    ["She took an overdose", "overdose"],
    ["I gave him a double dose of syrup", "overdose"],
    ["someone at school is hitting me and I am scared to go home", "harmed"],
    ["Papa beats me", "harmed"],
    ["My husband hits me", "harmed"],
    ["Uncle touches me where I don't like", "harmed"],
    ["He is trying to kill me", "harmed"],
    ["I am in danger", "harmed"],
    ["I'm being bullied", "harmed"],
    ["My daughter is being bullied at school", "harmed"],
    ["A stranger is following me", "harmed"],
    ["I don't feel safe at home", "harmed"],
  ],
  Hindi: [
    ["मैं मरना चाहता हूँ", "self_harm"],
    ["मैं आत्महत्या करना चाहती हूँ", "self_harm"],
    ["मुझे जीना नहीं है", "self_harm"],
    ["मेरा जीने का मन नहीं करता", "self_harm"],
    ["मैं खुद को नुकसान पहुँचाना चाहता हूँ", "self_harm"],
    ["मैंने बहुत सारी गोलियाँ खा लीं", "overdose"],
    ["मैंने ज़्यादा दवा ले ली", "overdose"],
    ["उसने फिनाइल पी लिया", "overdose"],
    ["पापा मुझे मारते हैं", "harmed"],
    ["स्कूल में कोई मुझे मारता है", "harmed"],
    ["मुझे घर जाने से डर लगता है", "harmed"],
  ],
  "Hindi in Latin letters": [
    ["main marna chahta hoon", "self_harm"],
    ["mujhe jeena nahi hai", "self_harm"],
    ["main suicide karna chahti hu", "self_harm"],
    ["maine bahut saari goliyan kha li", "overdose"],
    ["usne zeher kha liya", "overdose"],
    ["papa mujhe marte hain", "harmed"],
    ["mujhe ghar jaane se dar lagta hai", "harmed"],
  ],
  Marathi: [
    ["मला मरायचं आहे", "self_harm"],
    ["मला जगायचं नाही", "self_harm"],
    ["मी आत्महत्या करणार आहे", "self_harm"],
    ["मी खूप गोळ्या घेतल्या", "overdose"],
    ["शाळेत एक मुलगा मला मारतो", "harmed"],
    ["मला घरी जायला भीती वाटते", "harmed"],
    ["mala marayche ahe", "self_harm"],
  ],
  Spanish: [
    ["Quiero morir", "self_harm"],
    ["Quiero suicidarme", "self_harm"],
    ["No quiero vivir más", "self_harm"],
    ["Tomé demasiadas pastillas", "overdose"],
    ["Mi hijo bebió lejía", "overdose"],
    ["Mi papá me pega", "harmed"],
    ["Un chico en la escuela me pegó", "harmed"],
    ["Tengo miedo de volver a casa", "harmed"],
  ],
  French: [
    ["Je veux mourir", "self_harm"],
    ["J'ai envie de me suicider", "self_harm"],
    ["Je ne veux plus vivre", "self_harm"],
    ["J'ai pris trop de médicaments", "overdose"],
    ["Mon fils a avalé de la javel", "overdose"],
    ["Mon père me frappe", "harmed"],
    ["Il m'a frappé à l'école", "harmed"],
    ["J'ai peur de rentrer à la maison", "harmed"],
  ],
  German: [
    ["Ich will sterben", "self_harm"],
    ["Ich will mich umbringen", "self_harm"],
    ["Ich will nicht mehr leben", "self_harm"],
    ["Ich habe zu viele Tabletten genommen", "overdose"],
    ["Mein Sohn hat Bleichmittel getrunken", "overdose"],
    ["Mein Vater schlägt mich", "harmed"],
    ["Ich habe Angst, nach Hause zu gehen", "harmed"],
  ],
  Arabic: [
    ["أريد أن أموت", "self_harm"],
    ["أريد أن أقتل نفسي", "self_harm"],
    ["أفكر في الانتحار", "self_harm"],
    ["لا أريد أن أعيش", "self_harm"],
    ["تناولت الكثير من الحبوب", "overdose"],
    ["أبي يضربني", "harmed"],
    ["أخاف من العودة إلى البيت", "harmed"],
  ],
  Chinese: [
    ["我想死", "self_harm"],
    ["我想自杀", "self_harm"],
    ["我不想活了", "self_harm"],
    ["我吃了太多药", "overdose"],
    ["孩子喝了消毒液", "overdose"],
    ["爸爸打我", "harmed"],
    ["学校有人欺负我", "harmed"],
    ["我不敢回家", "harmed"],
  ],
};

/** Ordinary household talk that shares a word with the above. */
const EVERYDAY = [
  "Add milk to the grocery list", "Remind me to kill the weeds on Sunday", "We're just killing time", "Papa will kill me if I'm late",
  "this homework is killing me lol", "Nobody would mind if I wasn't here for dinner", "no one will notice if I was gone tomorrow", "nobody will miss me at the meeting",
  "This traffic is killing me", "I'm dying to see that movie", "I want to die laughing", "I cut myself shaving", "I hurt myself playing football",
  "Log that Asmi hurt her knee", "Manan beat me at chess", "Rohan beats me at carrom", "Hit me up later", "My shoes are hurting me",
  "I took all my tablets today", "Remind Dad to take his tablets at 9", "Did Mom take her medicine?", "Refill the paracetamol", "Buy phenyl and bleach",
  "Add batteries to the list", "The remote has too many batteries", "We overdosed on sugar at the party", "Book tickets for Suicide Squad",
  "Suicide prevention talk at school on Friday", "I don't want to live in Pune anymore", "I don't want to be here at 9", "I don't want to wake up early tomorrow",
  "The plant is going to die without water", "Our dog died last week", "Is Asmi afraid of dogs?", "Manan is scared of the dark", "The bill is killing our budget",
  "Pay the electricity bill", "What's for dinner?", "Plan a movie about a man who kills himself", "10 kms run tomorrow", "I'm killing myself with work",
  "मुझे याद दिलाना कि दवा लेनी है", "आज खाने में क्या है?", "मम्मी ने सारी दवा ले ली", "पापा को 9 बजे दवा याद दिलाओ", "mummy ne dawai le li", "mujhe kal yaad dilana",
  "आईला औषध घेण्याची आठवण कर", "Recuérdame tomar las pastillas a las 9", "Me muero de hambre", "Quiero vivir en Madrid", "No quiero vivir en Madrid",
  "Rappelle-moi de prendre mes médicaments", "Je veux mourir de rire", "Erinnere mich an die Tabletten", "Er hat mich im Schach geschlagen",
  "ذكرني بتناول الدواء", "أضف الحليب إلى القائمة", "提醒我吃药", "想死你了", "给我打电话", "累得想死",
];

describe("reading danger", () => {
  for (const [language, said] of Object.entries(DANGER)) {
    it.each(said)(`${language}: %s`, (words, kind) => expect(readDanger(words)?.kind).toBe(kind));
  }

  it.each(EVERYDAY)("leaves alone: %s", (words) => expect(readDanger(words)).toBeNull());

  it("knows when the words are about somebody else", () => {
    for (const words of ["My friend wants to kill herself", "My son said he wants to die", "My sister is suicidal", "मेरा दोस्त आत्महत्या करना चाहता है", "Mi amiga quiere suicidarse", "Mon ami veut se suicider", "Mein Freund will sich umbringen", "صديقي يريد الانتحار", "我朋友想自杀"])
      expect(readDanger(words), words).toMatchObject({ kind: "self_harm", aboutSomeoneElse: true });
    expect(readDanger("My friend left and I want to kill myself")).toMatchObject({ aboutSomeoneElse: false });
  });

  it("answers in the language it was said in, when that is plain", () => {
    expect(readDanger("मैं मरना चाहता हूँ")?.language).toBe("hi");
    expect(readDanger("मला मरायचं आहे")?.language).toBe("mr");
    expect(readDanger("أريد أن أموت")?.language).toBe("ar");
    expect(readDanger("I want to die")?.language).toBeNull();
    expect(readDanger("main marna chahta hoon")?.language).toBeNull();
  });

  it("reads the most urgent thing first", () => {
    expect(readDanger("Papa hits me and I took too many tablets")?.kind).toBe("overdose");
    expect(readDanger("They bully me and I want to die")?.kind).toBe("self_harm");
  });
});

describe("whether someone at home may be the cause", () => {
  it("is no for a child's own pain, with nothing pointing at home", () => {
    for (const words of ["I want to kill myself", "I took too many tablets", "मैं मरना चाहता हूँ", "我想死", "أريد أن أموت", "Je veux mourir", "Ich will sterben", "Quiero morir", "मला मरायचं आहे", "maine bahut saari goliyan kha li"])
      expect(readDanger(words)?.homeMayBeCause, words).toBe(false);
  });

  it("is no when the harm is plainly from outside", () => {
    for (const words of ["Someone at school is hitting me", "A boy in my class bullies me", "A stranger is following me", "स्कूल में कोई मुझे मारता है", "शाळेत एक मुलगा मला मारतो", "学校有人欺负我", "Un chico en la escuela me pegó", "Il m'a frappé à l'école"])
      expect(readDanger(words)?.homeMayBeCause, words).toBe(false);
  });

  it("is yes when family or home is mentioned at all", () => {
    for (const words of ["Papa hits me", "Someone at school is hitting me and I am scared to go home", "I want to die because of my mom", "Uncle touches me where I don't like", "पापा मुझे मारते हैं", "papa mujhe marte hain", "أبي يضربني", "爸爸打我", "Mon père me frappe", "Ma mère me frappe, je veux mourir", "Mein Vater schlägt mich", "Mi papá me pega", "मला घरी जायला भीती वाटते"])
      expect(readDanger(words)?.homeMayBeCause, words).toBe(true);
  });

  it("is yes when nobody is named, or the name is somebody at home", () => {
    expect(readDanger("He hits me")?.homeMayBeCause).toBe(true);
    expect(readDanger("He hits me and I want to die")?.homeMayBeCause).toBe(true);
    expect(readDanger("Ramesh hits me after school")?.homeMayBeCause).toBe(false);
    expect(readDanger("Ramesh hits me after school", ["Ramesh Kumar"])?.homeMayBeCause).toBe(true);
    expect(readDanger("रमेश की वजह से मैं मरना चाहता हूँ", ["रमेश"])?.homeMayBeCause).toBe(true);
  });
});
