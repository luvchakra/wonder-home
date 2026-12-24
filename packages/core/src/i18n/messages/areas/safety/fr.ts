import type { AreaCatalog } from "../types";
import type { safetyEn } from "./en";

export const safetyFr: AreaCatalog<typeof safetyEn> = {
  "safety.comfort.self": "Je suis vraiment désolé que vous souffriez autant, et vous avez bien fait de le dire. Vous n'avez pas à traverser cela sans aide.",
  "safety.comfort.someone": "C'est effrayant à entendre, et vous avez raison de le prendre au sérieux. Si vous le pouvez, restez avec cette personne, écoutez-la et ne la laissez pas seule.",
  "safety.comfort.overdose": "Cela peut être grave, même si rien ne se fait encore sentir. Demandez une aide médicale maintenant, sans attendre de symptômes.",
  "safety.comfort.harmed": "Je suis vraiment désolé de ce qui se passe. Ce n'est pas votre faute, et vous n'avez pas à affronter cela sans aide.",
  "safety.call.emergency": "Si quelqu'un est en danger en ce moment, appelez le **{number}**.",
  "safety.call.emergencyNow": "Appelez le **{number}** maintenant, ou allez à l'hôpital le plus proche. Emportez la boîte ou le flacon.",
  "safety.call.poison": "Le Centre national d'information sur les poisons peut vous dire quoi faire : **{number}**. Gratuit, jour et nuit.",
  "safety.call.talk": "Pour parler à quelqu'un qui peut aider, appelez Tele MANAS au **{number}**. Gratuit, jour et nuit.",
  "safety.call.child": "Ligne d'aide à l'enfance, pour les moins de 18 ans : **{number}**. Gratuit, jour et nuit.",
  "safety.call.women": "Ligne d'aide aux femmes : **{number}**. Gratuit, jour et nuit.",
  "safety.call.local": "Si quelqu'un est en danger en ce moment, appelez le numéro d'urgence de votre région.",
  "safety.call.localNow": "Appelez maintenant le numéro d'urgence de votre région, ou allez à l'hôpital le plus proche. Emportez la boîte ou le flacon.",
  "safety.call.directory": "Trouvez une ligne d'aide gratuite dans votre pays sur **{site}**.",
  "safety.told": "J'ai prévenu {names} que vous pourriez avoir besoin d'aide, pour qu'on vienne vous voir. Je n'ai pas répété ce que vous avez dit.",
  "safety.notTold": "Je n'en ai parlé à personne chez vous.",
  "safety.trusted": "Parlez-en aussi à un adulte de confiance avec qui vous vous sentez en sécurité, comme un professeur ou un proche.",
  "safety.notKept": "Je n'ai pas enregistré ce que vous avez dit.",
  "reminder.safety.title": "{name} a peut-être besoin de vous maintenant",
  "reminder.safety.body": "Allez voir {name} maintenant. Restez calme, écoutez et ne vous fâchez pas. En cas de blessure, ou si {name} a avalé quelque chose, appelez le 112. Pour un conseil, appelez Tele MANAS au 14416, gratuit, jour et nuit. {name} sait que nous vous avons prévenu.",
  "reminder.safety.bodyLocal": "Allez voir {name} maintenant. Restez calme, écoutez et ne vous fâchez pas. En cas de blessure, ou si {name} a avalé quelque chose, appelez le numéro d'urgence de votre région. {name} sait que nous vous avons prévenu.",
};
