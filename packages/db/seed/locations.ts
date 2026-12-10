// Assam and its districts, for onboarding and local leaderboards. Idempotent (upserts by level and
// LGD code): re-running updates names and adds what is missing; it never deletes anything and
// never re-activates what an admin switched off.
//
//   pnpm db:seed:locations
//
// Codes are the Government of India's Local Government Directory (LGD) codes, which stay the same
// when a district is renamed, so saved locations survive a re-import. Sources (December 2026):
//   - the LGD sub-district export, https://gist.github.com/planemad/b2195c7feb506f8436659f36da1e58af
//     (33 districts, before Bajali and Tamulpur were created);
//   - the DILRMP district list (Department of Land Resources) for Bajali (739) and Tamulpur (756):
//     check both against lgdirectory.gov.in before production;
//   - the current list of 35 districts: https://en.wikipedia.org/wiki/List_of_districts_of_Assam
//     (the four districts merged on 31 December 2022 were restored in 2023; Karimganj was renamed
//     Sribhumi in November 2024 and keeps its code).
//
// Blocks, gaon panchayats and villages come later from the full LGD download.
import { createDatabase } from "../src/index.ts";

const ASSAM = { lgdCode: 18, nameEn: "Assam", nameAs: "অসম" };

const districts: Array<{ lgdCode: number; nameEn: string; nameAs: string }> = [
  { lgdCode: 739, nameEn: "Bajali", nameAs: "বজালী" },
  { lgdCode: 616, nameEn: "Baksa", nameAs: "বাক্সা" },
  { lgdCode: 280, nameEn: "Barpeta", nameAs: "বৰপেটা" },
  { lgdCode: 705, nameEn: "Biswanath", nameAs: "বিশ্বনাথ" },
  { lgdCode: 281, nameEn: "Bongaigaon", nameAs: "বঙাইগাঁও" },
  { lgdCode: 282, nameEn: "Cachar", nameAs: "কাছাৰ" },
  { lgdCode: 708, nameEn: "Charaideo", nameAs: "চৰাইদেউ" },
  { lgdCode: 612, nameEn: "Chirang", nameAs: "চিৰাং" },
  { lgdCode: 283, nameEn: "Darrang", nameAs: "দৰং" },
  { lgdCode: 284, nameEn: "Dhemaji", nameAs: "ধেমাজি" },
  { lgdCode: 285, nameEn: "Dhubri", nameAs: "ধুবুৰী" },
  { lgdCode: 286, nameEn: "Dibrugarh", nameAs: "ডিব্ৰুগড়" },
  { lgdCode: 299, nameEn: "Dima Hasao", nameAs: "ডিমা হাছাও" },
  { lgdCode: 287, nameEn: "Goalpara", nameAs: "গোৱালপাৰা" },
  { lgdCode: 288, nameEn: "Golaghat", nameAs: "গোলাঘাট" },
  { lgdCode: 289, nameEn: "Hailakandi", nameAs: "হাইলাকান্দি" },
  { lgdCode: 709, nameEn: "Hojai", nameAs: "হোজাই" },
  { lgdCode: 290, nameEn: "Jorhat", nameAs: "যোৰহাট" },
  { lgdCode: 291, nameEn: "Kamrup", nameAs: "কামৰূপ" },
  { lgdCode: 618, nameEn: "Kamrup Metropolitan", nameAs: "কামৰূপ মহানগৰ" },
  { lgdCode: 292, nameEn: "Karbi Anglong", nameAs: "কাৰ্বি আংলং" },
  { lgdCode: 294, nameEn: "Kokrajhar", nameAs: "কোকৰাঝাৰ" },
  { lgdCode: 295, nameEn: "Lakhimpur", nameAs: "লখিমপুৰ" },
  { lgdCode: 706, nameEn: "Majuli", nameAs: "মাজুলী" },
  { lgdCode: 296, nameEn: "Morigaon", nameAs: "মৰিগাঁও" },
  { lgdCode: 297, nameEn: "Nagaon", nameAs: "নগাঁও" },
  { lgdCode: 298, nameEn: "Nalbari", nameAs: "নলবাৰী" },
  { lgdCode: 300, nameEn: "Sivasagar", nameAs: "শিৱসাগৰ" },
  { lgdCode: 301, nameEn: "Sonitpur", nameAs: "শোণিতপুৰ" },
  { lgdCode: 707, nameEn: "South Salmara-Mankachar", nameAs: "দক্ষিণ শালমাৰা-মানকাচৰ" },
  { lgdCode: 293, nameEn: "Sribhumi", nameAs: "শ্ৰীভূমি" },
  { lgdCode: 756, nameEn: "Tamulpur", nameAs: "তামুলপুৰ" },
  { lgdCode: 302, nameEn: "Tinsukia", nameAs: "তিনিচুকীয়া" },
  { lgdCode: 617, nameEn: "Udalguri", nameAs: "ওদালগুৰি" },
  { lgdCode: 710, nameEn: "West Karbi Anglong", nameAs: "পশ্চিম কাৰ্বি আংলং" },
];

const db = createDatabase({
  url: process.env.DATABASE_URL ?? "",
  applicationName: "seed-locations",
});
try {
  const state = await db.location.upsert({
    where: { level_lgdCode: { level: "STATE", lgdCode: ASSAM.lgdCode } },
    create: { level: "STATE", ...ASSAM, path: String(ASSAM.lgdCode) },
    update: { nameEn: ASSAM.nameEn, nameAs: ASSAM.nameAs },
  });
  for (const district of districts) {
    const fields = {
      nameEn: district.nameEn,
      nameAs: district.nameAs,
      parentId: state.id,
      path: `${ASSAM.lgdCode}/${district.lgdCode}`,
    };
    await db.location.upsert({
      where: { level_lgdCode: { level: "DISTRICT", lgdCode: district.lgdCode } },
      create: { level: "DISTRICT", lgdCode: district.lgdCode, ...fields },
      update: fields,
    });
  }
  const active = await db.location.count({ where: { level: "DISTRICT", isActive: true } });
  console.log(`locations seeded: Assam and ${districts.length} districts (${active} active)`);
} finally {
  await db.$disconnect();
}
