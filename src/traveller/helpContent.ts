// Help centre content (ADR-031). Static and versioned in Git: change `helpContentVersion`
// with every wording change so a reviewed version can be named in sign-off.
// Rules for every answer: describe only what the product does today, never promise coverage,
// payment, approval, a monitored emergency service or a response time.
// Lao text is a DRAFT pending review by a Lao speaker, like src/i18n.ts.

export const helpContentVersion = '2026-12-03.1';

type Text = { en: string; lo: string };
export type HelpEntry = {
  id: string;
  topic: Text;
  question: Text;
  /** Paragraphs. */
  answer: { en: string[]; lo: string[] };
};

const topics = {
  buying: { en: 'Buying insurance', lo: 'ການຊື້ປະກັນໄພ' },
  demo: { en: 'Demonstration', lo: 'ການສາທິດ' },
  payment: { en: 'Payment', lo: 'ການຈ່າຍເງິນ' },
  wallet: { en: 'Wallet and offline use', lo: 'ກະເປົາ ແລະ ການໃຊ້ແບບອອບລາຍ' },
  sos: { en: 'SOS', lo: 'SOS' },
  hospitals: { en: 'Hospitals', lo: 'ໂຮງໝໍ' },
  family: { en: 'Family and claims', lo: 'ຄອບຄົວ ແລະ ການຮຽກຮ້ອງ' },
  privacy: { en: 'Privacy and passport data', lo: 'ຄວາມເປັນສ່ວນຕົວ ແລະ ຂໍ້ມູນໜັງສືຜ່ານແດນ' },
  contact: { en: 'Contacting us', lo: 'ການຕິດຕໍ່ພວກເຮົາ' },
} satisfies Record<string, Text>;

export const helpEntries: HelpEntry[] = [
  {
    id: 'buy-steps',
    topic: topics.buying,
    question: { en: 'How do I insure a trip?', lo: 'ຂ້ອຍຈະປະກັນການເດີນທາງແນວໃດ?' },
    answer: {
      en: [
        'Choose Insure a trip on Home or Trips. Enter your dates, destination and travellers, review a demonstration quote, accept its terms and complete the demonstration payment.',
        'During the pilot every step is a demonstration. No insurance policy is issued and nothing is charged.',
      ],
      lo: [
        'ເລືອກ "ປະກັນການເດີນທາງ" ຢູ່ໜ້າຫຼັກ ຫຼື ການເດີນທາງ. ໃສ່ວັນທີ, ຈຸດໝາຍ ແລະ ຜູ້ເດີນທາງ, ກວດເບິ່ງໃບສະເໜີລາຄາສາທິດ, ຍອມຮັບເງື່ອນໄຂ ແລະ ສຳເລັດການຈ່າຍເງິນສາທິດ.',
        'ໃນໄລຍະທົດລອງ ທຸກຂັ້ນຕອນແມ່ນການສາທິດ. ບໍ່ມີກົມທຳປະກັນໄພອອກໃຫ້ ແລະ ບໍ່ມີການເກັບເງິນ.',
      ],
    },
  },
  {
    id: 'buy-who',
    topic: topics.buying,
    question: {
      en: 'Which insurer will cover my trip?',
      lo: 'ບໍລິສັດປະກັນໄພໃດຈະຄຸ້ມຄອງການເດີນທາງຂອງຂ້ອຍ?',
    },
    answer: {
      en: [
        'None yet. The insurers and products shown are demonstration examples. Real insurers, approved packages and prices have not been connected to this app.',
      ],
      lo: [
        'ຍັງບໍ່ມີ. ບໍລິສັດປະກັນໄພ ແລະ ຜະລິດຕະພັນທີ່ສະແດງແມ່ນຕົວຢ່າງສາທິດ. ຍັງບໍ່ໄດ້ເຊື່ອມຕໍ່ບໍລິສັດປະກັນໄພແທ້, ແພັກເກດທີ່ອະນຸມັດ ແລະ ລາຄາກັບແອັບນີ້.',
      ],
    },
  },
  {
    id: 'demo-meaning',
    topic: topics.demo,
    question: {
      en: 'What does "Demonstration" mean? Am I insured?',
      lo: '"ສາທິດ" ໝາຍຄວາມວ່າແນວໃດ? ຂ້ອຍມີປະກັນໄພບໍ?',
    },
    answer: {
      en: [
        'You are not insured by this app. Demonstration means the data is synthetic and no real insurance coverage, payment or government approval is created, whatever a status says.',
        'Do not rely on anything in this app for your travel. If you need insurance, buy it from a licensed insurer.',
      ],
      lo: [
        'ທ່ານບໍ່ໄດ້ຮັບການປະກັນໄພຈາກແອັບນີ້. ສາທິດໝາຍຄວາມວ່າຂໍ້ມູນເປັນຂໍ້ມູນຈຳລອງ ແລະ ບໍ່ມີການຄຸ້ມຄອງປະກັນໄພ, ການຈ່າຍເງິນ ຫຼື ການອະນຸມັດຂອງລັດແທ້ເກີດຂຶ້ນ, ບໍ່ວ່າສະຖານະຈະສະແດງແນວໃດ.',
        'ຢ່າເພິ່ງພາສິ່ງໃດໃນແອັບນີ້ສຳລັບການເດີນທາງຂອງທ່ານ. ຖ້າທ່ານຕ້ອງການປະກັນໄພ, ໃຫ້ຊື້ຈາກບໍລິສັດປະກັນໄພທີ່ມີໃບອະນຸຍາດ.',
      ],
    },
  },
  {
    id: 'demo-qr',
    topic: topics.demo,
    question: {
      en: 'What does someone see when they scan my QR code?',
      lo: 'ຄົນອື່ນຈະເຫັນຫຍັງເມື່ອສະແກນ QR ຂອງຂ້ອຍ?',
    },
    answer: {
      en: [
        'A short public page: whether the code matches the current trip, your name with most letters hidden, the trip dates, and the insurance and TeleTour statuses shown separately. It never shows your document number or date of birth.',
        'The page says clearly that it is a demonstration and not proof of coverage.',
      ],
      lo: [
        'ໜ້າສາທາລະນະສັ້ນໆ: ລະຫັດກົງກັບການເດີນທາງປັດຈຸບັນຫຼືບໍ່, ຊື່ຂອງທ່ານທີ່ເຊື່ອງຕົວອັກສອນສ່ວນໃຫຍ່, ວັນທີເດີນທາງ, ແລະ ສະຖານະປະກັນໄພ ແລະ TeleTour ແຍກກັນ. ບໍ່ເຄີຍສະແດງເລກເອກະສານ ຫຼື ວັນເດືອນປີເກີດ.',
        'ໜ້ານີ້ບອກຢ່າງຊັດເຈນວ່າເປັນການສາທິດ ແລະ ບໍ່ແມ່ນຫຼັກຖານການຄຸ້ມຄອງ.',
      ],
    },
  },
  {
    id: 'payment-states',
    topic: topics.payment,
    question: { en: 'What do the payment states mean?', lo: 'ສະຖານະການຈ່າຍເງິນໝາຍຄວາມວ່າແນວໃດ?' },
    answer: {
      en: [
        'Payment pending: nothing has been paid. Payment simulated: the demonstration simulator recorded a success, but no money moved. Payment failed (demo): the simulator recorded a failure.',
        'Insurance issuance pending: the demonstration payment succeeded and the insurer step has not finished. Insurer confirmed (demo): a simulated insurer answer. None of these states means you are covered.',
      ],
      lo: [
        'ລໍຖ້າການຈ່າຍເງິນ: ຍັງບໍ່ໄດ້ຈ່າຍຫຍັງ. ຈຳລອງການຈ່າຍເງິນແລ້ວ: ລະບົບຈຳລອງບັນທຶກວ່າສຳເລັດ, ແຕ່ບໍ່ມີເງິນເຄື່ອນຍ້າຍ. ການຈ່າຍເງິນລົ້ມເຫຼວ (ສາທິດ): ລະບົບຈຳລອງບັນທຶກວ່າລົ້ມເຫຼວ.',
        'ລໍຖ້າອອກປະກັນໄພ: ການຈ່າຍເງິນສາທິດສຳເລັດ ແລະ ຂັ້ນຕອນຂອງບໍລິສັດປະກັນໄພຍັງບໍ່ແລ້ວ. ບໍລິສັດປະກັນໄພຢືນຢັນ (ສາທິດ): ຄຳຕອບທີ່ຈຳລອງ. ບໍ່ມີສະຖານະໃດໝາຍຄວາມວ່າທ່ານໄດ້ຮັບການຄຸ້ມຄອງ.',
      ],
    },
  },
  {
    id: 'payment-charged',
    topic: topics.payment,
    question: {
      en: 'Was my card or bank account charged?',
      lo: 'ບັດ ຫຼື ບັນຊີທະນາຄານຂອງຂ້ອຍຖືກຕັດເງິນບໍ?',
    },
    answer: {
      en: [
        'No. The pilot does not connect to any card, bank or QR payment provider. Do not enter real card or bank details anywhere in this app.',
      ],
      lo: [
        'ບໍ່. ໄລຍະທົດລອງບໍ່ໄດ້ເຊື່ອມຕໍ່ກັບຜູ້ໃຫ້ບໍລິການບັດ, ທະນາຄານ ຫຼື ການຈ່າຍເງິນ QR ໃດໆ. ຢ່າໃສ່ຂໍ້ມູນບັດ ຫຼື ທະນາຄານແທ້ໃນແອັບນີ້.',
      ],
    },
  },
  {
    id: 'wallet-offline',
    topic: topics.wallet,
    question: {
      en: 'Can I use the app without an internet connection?',
      lo: 'ຂ້ອຍໃຊ້ແອັບໂດຍບໍ່ມີອິນເຕີເນັດໄດ້ບໍ?',
    },
    answer: {
      en: [
        'Only partly. Opening and updating your trips needs a connection. When this phone is offline the app says so instead of showing an error, and you can retry when you are back online.',
        'A wallet that keeps trip cards on this phone is being added during the pilot. Anything shown offline may be out of date, and it is never proof of coverage.',
      ],
      lo: [
        'ໄດ້ບາງສ່ວນ. ການເປີດ ແລະ ອັບເດດການເດີນທາງຕ້ອງມີການເຊື່ອມຕໍ່. ເມື່ອໂທລະສັບນີ້ອອບລາຍ ແອັບຈະບອກແທນທີ່ຈະສະແດງຂໍ້ຜິດພາດ, ແລະ ທ່ານສາມາດລອງໃໝ່ເມື່ອກັບມາອອນລາຍ.',
        'ກະເປົາທີ່ເກັບບັດການເດີນທາງໄວ້ໃນໂທລະສັບນີ້ກຳລັງຖືກເພີ່ມໃນໄລຍະທົດລອງ. ສິ່ງທີ່ສະແດງແບບອອບລາຍອາດບໍ່ເປັນປັດຈຸບັນ ແລະ ບໍ່ແມ່ນຫຼັກຖານການຄຸ້ມຄອງ.',
      ],
    },
  },
  {
    id: 'sos-monitored',
    topic: topics.sos,
    question: { en: 'Does someone watch SOS requests?', lo: 'ມີຄົນຕິດຕາມຄຳຂໍ SOS ບໍ?' },
    answer: {
      en: [
        'No. SOS in this app is not monitored and does not alert anyone. In an emergency, call local emergency services or go to the nearest hospital first.',
      ],
      lo: [
        'ບໍ່. SOS ໃນແອັບນີ້ບໍ່ມີຄົນຕິດຕາມ ແລະ ບໍ່ແຈ້ງເຕືອນໃຜ. ໃນກໍລະນີສຸກເສີນ, ໃຫ້ໂທຫາບໍລິການສຸກເສີນທ້ອງຖິ່ນ ຫຼື ໄປໂຮງໝໍທີ່ໃກ້ທີ່ສຸດກ່ອນ.',
      ],
    },
  },
  {
    id: 'hospitals-coverage',
    topic: topics.hospitals,
    question: {
      en: 'Is a hospital in the app covered by my insurance?',
      lo: 'ໂຮງໝໍໃນແອັບຢູ່ໃນການຄຸ້ມຄອງຂອງປະກັນໄພຂ້ອຍບໍ?',
    },
    answer: {
      en: [
        'The hospital list is not a coverage or network list. A hospital being listed does not mean an insurer will pay for treatment there. Confirm with the insurer and the facility before treatment when you can.',
      ],
      lo: [
        'ລາຍຊື່ໂຮງໝໍບໍ່ແມ່ນລາຍຊື່ການຄຸ້ມຄອງ ຫຼື ເຄືອຂ່າຍ. ການມີຊື່ໂຮງໝໍບໍ່ໄດ້ໝາຍຄວາມວ່າບໍລິສັດປະກັນໄພຈະຈ່າຍຄ່າປິ່ນປົວຢູ່ທີ່ນັ້ນ. ໃຫ້ຢືນຢັນກັບບໍລິສັດປະກັນໄພ ແລະ ສະຖານທີ່ກ່ອນການປິ່ນປົວເມື່ອເຮັດໄດ້.',
      ],
    },
  },
  {
    id: 'family-link',
    topic: topics.family,
    question: {
      en: 'Can I add my family or make a claim?',
      lo: 'ຂ້ອຍເພີ່ມຄອບຄົວ ຫຼື ຮຽກຮ້ອງໄດ້ບໍ?',
    },
    answer: {
      en: [
        'You can name the people travelling with you when you insure a trip. Linked family accounts are being designed and may not be in your app yet.',
        'Claims cannot be submitted in this app. If you hold a real policy from an insurer, follow that insurer’s claim instructions.',
      ],
      lo: [
        'ທ່ານສາມາດລະບຸຊື່ຄົນທີ່ເດີນທາງກັບທ່ານເມື່ອປະກັນການເດີນທາງ. ບັນຊີຄອບຄົວທີ່ເຊື່ອມໂຍງກັນກຳລັງອອກແບບ ແລະ ອາດຍັງບໍ່ມີໃນແອັບຂອງທ່ານ.',
        'ບໍ່ສາມາດຍື່ນການຮຽກຮ້ອງໃນແອັບນີ້. ຖ້າທ່ານມີກົມທຳແທ້ຈາກບໍລິສັດປະກັນໄພ, ໃຫ້ປະຕິບັດຕາມຄຳແນະນຳການຮຽກຮ້ອງຂອງບໍລິສັດນັ້ນ.',
      ],
    },
  },
  {
    id: 'privacy-passport',
    topic: topics.privacy,
    question: {
      en: 'What happens to my passport details?',
      lo: 'ຂໍ້ມູນໜັງສືຜ່ານແດນຂອງຂ້ອຍຈະເປັນແນວໃດ?',
    },
    answer: {
      en: [
        'During the pilot, enter synthetic or specimen details only, never your real passport. Trip details are stored encrypted and are visible to your account and the people working on your trip.',
        'Rules for how long data is kept have not been decided yet. Do not put passport numbers, card numbers or medical details in a contact message.',
      ],
      lo: [
        'ໃນໄລຍະທົດລອງ, ໃຫ້ໃສ່ຂໍ້ມູນຈຳລອງ ຫຼື ຕົວຢ່າງເທົ່ານັ້ນ, ບໍ່ແມ່ນໜັງສືຜ່ານແດນແທ້ຂອງທ່ານ. ຂໍ້ມູນການເດີນທາງຖືກເກັບແບບເຂົ້າລະຫັດ ແລະ ເຫັນໄດ້ໂດຍບັນຊີຂອງທ່ານ ແລະ ຜູ້ທີ່ເຮັດວຽກກ່ຽວກັບການເດີນທາງຂອງທ່ານ.',
        'ຍັງບໍ່ໄດ້ຕັດສິນກົດລະບຽບວ່າຈະເກັບຂໍ້ມູນດົນປານໃດ. ຢ່າໃສ່ເລກໜັງສືຜ່ານແດນ, ເລກບັດ ຫຼື ຂໍ້ມູນທາງການແພດໃນຂໍ້ຄວາມຕິດຕໍ່.',
      ],
    },
  },
  {
    id: 'contact-us',
    topic: topics.contact,
    question: { en: 'How do I contact you?', lo: 'ຂ້ອຍຈະຕິດຕໍ່ພວກເຮົາແນວໃດ?' },
    answer: {
      en: [
        'Use the contact form in Help. There is no staffed support desk during the pilot; requests are reviewed by the pilot team, and we cannot promise when you will get a reply.',
        'Phone and chat channels are not set up yet. For an emergency, contact local emergency services, not this form.',
      ],
      lo: [
        'ໃຊ້ແບບຟອມຕິດຕໍ່ໃນສ່ວນຊ່ວຍເຫຼືອ. ບໍ່ມີໂຕະບໍລິການທີ່ມີພະນັກງານໃນໄລຍະທົດລອງ; ຄຳຂໍຖືກກວດເບິ່ງໂດຍທີມທົດລອງ, ແລະ ພວກເຮົາບໍ່ສາມາດສັນຍາວ່າທ່ານຈະໄດ້ຮັບຄຳຕອບເມື່ອໃດ.',
        'ຊ່ອງທາງໂທລະສັບ ແລະ ແຊັດຍັງບໍ່ໄດ້ຕັ້ງຄ່າ. ສຳລັບກໍລະນີສຸກເສີນ, ໃຫ້ຕິດຕໍ່ບໍລິການສຸກເສີນທ້ອງຖິ່ນ, ບໍ່ແມ່ນແບບຟອມນີ້.',
      ],
    },
  },
];

const fold = (value: string) => value.toLocaleLowerCase().normalize('NFC');

/** Entries whose topic, question or answer contain every search word, in either language. */
export function searchHelp(query: string, entries: HelpEntry[] = helpEntries): HelpEntry[] {
  const words = fold(query).split(/\s+/).filter(Boolean);
  if (!words.length) return entries;
  return entries.filter((entry) => {
    const text = fold(
      [
        entry.topic.en,
        entry.topic.lo,
        entry.question.en,
        entry.question.lo,
        ...entry.answer.en,
        ...entry.answer.lo,
      ].join(' '),
    );
    return words.every((word) => text.includes(word));
  });
}
