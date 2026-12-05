// Lao drafts for the English UI text (keys). Loaded on demand by i18n.ts, so English
// sessions do not download them (Lighthouse LCP budget, ADR-032).
// DRAFT: machine-assisted Lao wording pending review by a Lao speaker (see i18n.ts).
export const LO: Record<string, string> = {
  // Welcome and sign-in
  'Opening your travel workspace…': 'ກຳລັງເປີດພື້ນທີ່ການເດີນທາງຂອງທ່ານ…',
  'TRAVEL WITH CLARITY': 'ເດີນທາງຢ່າງຊັດເຈນ',
  'A BETTER WAY TO BEGIN': 'ວິທີເລີ່ມຕົ້ນທີ່ດີກວ່າ',
  'Your journey.': 'ການເດີນທາງຂອງທ່ານ.',
  'Everything in view.': 'ເຫັນທຸກຢ່າງຊັດເຈນ.',
  'Plan your trip, bring your group together, and follow every step of your insurance application in one place.':
    'ວາງແຜນການເດີນທາງ, ລວມກຸ່ມຂອງທ່ານ ແລະ ຕິດຕາມທຸກຂັ້ນຕອນຂອງໃບສະໝັກປະກັນໄພໃນບ່ອນດຽວ.',
  'Clear application status': 'ສະຖານະໃບສະໝັກທີ່ຊັດເຈນ',
  'Individual & group travel': 'ການເດີນທາງສ່ວນບຸກຄົນ ແລະ ເປັນກຸ່ມ',
  'Made for journeys across Laos': 'ສ້າງຂຶ້ນສຳລັບການເດີນທາງທົ່ວລາວ',
  'Welcome to eTravel': 'ຍິນດີຕ້ອນຮັບສູ່ eTravel',
  'Sign in to your travel workspace.': 'ເຂົ້າສູ່ລະບົບພື້ນທີ່ການເດີນທາງຂອງທ່ານ.',
  'Sign out': 'ອອກຈາກລະບົບ',
  'Local demonstration': 'ການສາທິດໃນເຄື່ອງ',
  'Use synthetic data only. No payments, official approvals, or insurance coverage are created.':
    'ໃຊ້ຂໍ້ມູນຈຳລອງເທົ່ານັ້ນ. ບໍ່ມີການຊຳລະເງິນ, ການອະນຸມັດຢ່າງເປັນທາງການ ຫຼື ຄວາມຄຸ້ມຄອງປະກັນໄພເກີດຂຶ້ນ.',
  'Choose a demonstration account': 'ເລືອກບັນຊີສາທິດ',
  'Demonstration account': 'ບັນຊີສາທິດ',
  'Select a workspace': 'ເລືອກພື້ນທີ່ເຮັດວຽກ',
  'Continue with secure sign-in': 'ສືບຕໍ່ດ້ວຍການເຂົ້າລະບົບທີ່ປອດໄພ',
  'Your account permissions control access to each workspace.':
    'ສິດຂອງບັນຊີທ່ານກຳນົດການເຂົ້າເຖິງແຕ່ລະພື້ນທີ່ເຮັດວຽກ.',
  'Thoughtful travel starts with clear information.': 'ການເດີນທາງທີ່ດີເລີ່ມຈາກຂໍ້ມູນທີ່ຊັດເຈນ.',

  // Shell and navigation
  'Skip to content': 'ຂ້າມໄປຫາເນື້ອໃນ',
  'YOUR WORKSPACE': 'ພື້ນທີ່ເຮັດວຽກຂອງທ່ານ',
  'Workspace navigation': 'ເມນູພື້ນທີ່ເຮັດວຽກ',
  'A little guidance?': 'ຕ້ອງການຄຳແນະນຳບໍ?',
  'For emergencies, contact local emergency services. Claims need verified insurer details.':
    'ກໍລະນີສຸກເສີນ, ຕິດຕໍ່ໜ່ວຍບໍລິການສຸກເສີນໃນທ້ອງຖິ່ນ. ການຮຽກຮ້ອງຄ່າສິນໄໝຕ້ອງມີຂໍ້ມູນບໍລິສັດປະກັນໄພທີ່ຢັ້ງຢືນແລ້ວ.',
  Workspace: 'ພື້ນທີ່ເຮັດວຽກ',
  'Insurer portal': 'ປະຕູບໍລິສັດປະກັນໄພ',
  'Officer portal': 'ປະຕູເຈົ້າໜ້າທີ່',
  'Travel desk': 'ໂຕະບໍລິການເດີນທາງ',
  'Switch demonstration account': 'ປ່ຽນບັນຊີສາທິດ',
  'Demonstration workspace': 'ພື້ນທີ່ສາທິດ',
  'Synthetic data only · No real coverage, official approvals, or payments':
    'ຂໍ້ມູນຈຳລອງເທົ່ານັ້ນ · ບໍ່ມີຄວາມຄຸ້ມຄອງ, ການອະນຸມັດ ຫຼື ການຊຳລະເງິນແທ້',
  'Secure workspace · Status you can follow': 'ພື້ນທີ່ປອດໄພ · ສະຖານະທີ່ທ່ານຕິດຕາມໄດ້',
  Overview: 'ພາບລວມ',
  'Review queue': 'ລາຍການລໍຖ້າກວດກາ',
  'Insure Application': 'ໃບສະໝັກປະກັນໄພ',
  'Tele Tour Contract': 'ສັນຍາ TeleTour',
  Refund: 'ການຄືນເງິນ',
  Claim: 'ການຮຽກຮ້ອງຄ່າສິນໄໝ',
  SOS: 'SOS',
  'Hospital Directory': 'ລາຍຊື່ໂຮງໝໍ',
  Settings: 'ການຕັ້ງຄ່າ',
  // Starts with the visible brand text (eTravel + INSURANCE) so the accessible name contains it.
  'eTravel Insurance home': 'eTravel ປະກັນໄພ ໜ້າຫຼັກ',
  'Dismiss error': 'ປິດຂໍ້ຜິດພາດ',

  // Lists and filters
  'Insurer queue could not be loaded.': 'ບໍ່ສາມາດໂຫຼດລາຍການຂອງບໍລິສັດປະກັນໄພໄດ້.',
  'Loading insurer queue…': 'ກຳລັງໂຫຼດລາຍການບໍລິສັດປະກັນໄພ…',
  'Loading assigned queue…': 'ກຳລັງໂຫຼດລາຍການທີ່ໄດ້ຮັບມອບໝາຍ…',
  'GROUP TRAVEL': 'ການເດີນທາງເປັນກຸ່ມ',
  'Open a group case to prepare or review its separate TeleTour submission.':
    'ເປີດເອກະສານກຸ່ມເພື່ອກະກຽມ ຫຼື ກວດກາການຍື່ນ TeleTour ແຍກຕ່າງຫາກ.',
  'New group trip': 'ການເດີນທາງກຸ່ມໃໝ່',
  'Case reference': 'ເລກອ້າງອີງເອກະສານ',
  'Search case reference': 'ຄົ້ນຫາເລກອ້າງອີງເອກະສານ',
  Search: 'ຄົ້ນຫາ',
  'matching group trips · showing': 'ການເດີນທາງກຸ່ມທີ່ກົງກັນ · ສະແດງ',
  'No group trip matches that reference.': 'ບໍ່ມີການເດີນທາງກຸ່ມທີ່ກົງກັບເລກອ້າງອີງນັ້ນ.',
  'No group trips yet. Create a shared trip, then add travellers and a TeleTour plan.':
    'ຍັງບໍ່ມີການເດີນທາງກຸ່ມ. ສ້າງການເດີນທາງຮ່ວມ, ຈາກນັ້ນເພີ່ມຜູ້ເດີນທາງ ແລະ ແຜນ TeleTour.',
  Previous: 'ກ່ອນໜ້າ',
  Next: 'ຕໍ່ໄປ',
  'Loading group trips…': 'ກຳລັງໂຫຼດການເດີນທາງກຸ່ມ…',
  'TRAVEL SERVICES': 'ບໍລິການການເດີນທາງ',
  'Service information only.': 'ຂໍ້ມູນບໍລິການເທົ່ານັ້ນ.',
  'Loading application…': 'ກຳລັງໂຫຼດໃບສະໝັກ…',
  'Loading TeleTour case…': 'ກຳລັງໂຫຼດເອກະສານ TeleTour…',
  'YOUR TRAVEL DESK': 'ໂຕະບໍລິການເດີນທາງຂອງທ່ານ',
  'One place for every trip, traveller, and next step.':
    'ບ່ອນດຽວສຳລັບທຸກການເດີນທາງ, ຜູ້ເດີນທາງ ແລະ ຂັ້ນຕອນຕໍ່ໄປ.',
  'New application': 'ໃບສະໝັກໃໝ່',
  Reference: 'ເລກອ້າງອີງ',
  'Search reference': 'ຄົ້ນຫາເລກອ້າງອີງ',
  Type: 'ປະເພດ',
  'All types': 'ທຸກປະເພດ',
  Individual: 'ສ່ວນບຸກຄົນ',
  Group: 'ກຸ່ມ',
  Submission: 'ການຍື່ນ',
  All: 'ທັງໝົດ',
  Draft: 'ຮ່າງ',
  Submitted: 'ຍື່ນແລ້ວ',
  'matching applications · showing': 'ໃບສະໝັກທີ່ກົງກັນ · ສະແດງ',
  'Loading applications…': 'ກຳລັງໂຫຼດໃບສະໝັກ…',
  // Planned portals (draft Lao, pending review)
  'This workspace is not open yet': 'ພື້ນທີ່ເຮັດວຽກນີ້ຍັງບໍ່ເປີດເທື່ອ',
  'Your account belongs to a portal that opens in a later phase. It cannot show cases, payments or approvals yet.':
    'ບັນຊີຂອງທ່ານເປັນຂອງປອດທັນທີ່ຈະເປີດໃນໄລຍະຕໍ່ໄປ. ມັນຍັງບໍ່ສາມາດສະແດງກໍລະນີ, ການຊຳລະ ຫຼື ການອະນຸມັດໄດ້.',
  'Your assigned area': 'ພື້ນທີ່ທີ່ໄດ້ຮັບມອບໝາຍ',
  'No area is assigned to this account.': 'ບັນຊີນີ້ຍັງບໍ່ໄດ້ຮັບມອບໝາຍພື້ນທີ່.',
  'Loading…': 'ກຳລັງໂຫຼດ…',
  // Design system kit (draft Lao, pending review)
  'No change': 'ບໍ່ມີການປ່ຽນແປງ',
  Updated: 'ອັບເດດ',
  'Overdue by': 'ເກີນກຳນົດ',
  'Due soon:': 'ໃກ້ຮອດກຳນົດ:',
  'Due in': 'ຮອດກຳນົດໃນ',
  Application: 'ໃບສະໝັກ',
  'Travel dates': 'ວັນທີເດີນທາງ',
  Action: 'ການດຳເນີນການ',
  Status: 'ສະຖານະ',
  to: 'ຫາ',
  of: 'ຈາກ',
  Page: 'ໜ້າ',
  'No matching applications': 'ບໍ່ມີໃບສະໝັກທີ່ກົງກັນ',
  'Your next chapter starts here': 'ບົດຕໍ່ໄປຂອງທ່ານເລີ່ມທີ່ນີ້',
  'Try another reference or filter.': 'ລອງເລກອ້າງອີງ ຫຼື ຕົວກັ່ນຕອງອື່ນ.',
  'When you start an application, your trip and its progress will appear here.':
    'ເມື່ອທ່ານເລີ່ມໃບສະໝັກ, ການເດີນທາງ ແລະ ຄວາມຄືບໜ້າຈະສະແດງຢູ່ນີ້.',
  'Create your first application': 'ສ້າງໃບສະໝັກທຳອິດຂອງທ່ານ',

  // Overview
  'A LITTLE MORE PEACE OF MIND': 'ສະບາຍໃຈຂຶ້ນອີກໜ້ອຍໜຶ່ງ',
  'Your journeys, in view.': 'ການເດີນທາງຂອງທ່ານ, ເບິ່ງແຍງໄດ້',
  'Welcome back,': 'ຍິນດີຕ້ອນຮັບກັບມາ,',
  '. Let’s get your next trip moving.': '. ມາເລີ່ມການເດີນທາງຄັ້ງຕໍ່ໄປກັນເລີຍ.',
  'A NEW JOURNEY AWAITS': 'ການເດີນທາງໃໝ່ລໍຖ້າຢູ່',
  'Less paperwork.': 'ເອກະສານໜ້ອຍລົງ.',
  'More possibility.': 'ໂອກາດຫຼາຍຂຶ້ນ.',
  'Start an individual application or bring your tour group together. We’ll keep every next step clear.':
    'ເລີ່ມໃບສະໝັກສ່ວນບຸກຄົນ ຫຼື ລວມກຸ່ມທ່ອງທ່ຽວຂອງທ່ານ. ພວກເຮົາຈະເຮັດໃຫ້ທຸກຂັ້ນຕອນຊັດເຈນ.',
  'Start an application': 'ເລີ່ມໃບສະໝັກ',
  'Where will your next journey take you?': 'ການເດີນທາງຄັ້ງຕໍ່ໄປຈະພາທ່ານໄປໃສ?',
  'Most recent 100': '100 ລາຍການຫຼ້າສຸດ',
  'Your workspace': 'ພື້ນທີ່ເຮັດວຽກຂອງທ່ານ',
  'PICK UP WHERE YOU LEFT OFF': 'ສືບຕໍ່ຈາກບ່ອນທີ່ຄ້າງໄວ້',
  'Recent applications': 'ໃບສະໝັກຫຼ້າສຸດ',
  'View all': 'ເບິ່ງທັງໝົດ',
  'Know where you stand': 'ຮູ້ວ່າທ່ານຢູ່ຂັ້ນຕອນໃດ',
  'Payment, review, and insurer confirmation each have their own status. Coverage begins only after authoritative insurer confirmation.':
    'ການຊຳລະເງິນ, ການກວດກາ ແລະ ການຢືນຢັນຂອງບໍລິສັດປະກັນໄພມີສະຖານະແຍກກັນ. ຄວາມຄຸ້ມຄອງເລີ່ມພຽງແຕ່ຫຼັງຈາກບໍລິສັດປະກັນໄພຢືນຢັນຢ່າງເປັນທາງການ.',
  'Travelling as a group?': 'ເດີນທາງເປັນກຸ່ມບໍ?',
  'Prepare your manifest, licence details, and daily itinerary together before submitting a frozen tour version.':
    'ກະກຽມລາຍຊື່ຜູ້ເດີນທາງ, ຂໍ້ມູນໃບອະນຸຍາດ ແລະ ແຜນການເດີນທາງປະຈຳວັນ ກ່ອນຍື່ນສະບັບທີ່ລັອກແລ້ວ.',

  // New application and step 1
  'Application steps': 'ຂັ້ນຕອນໃບສະໝັກ',
  'Dates, destination and entry': 'ວັນທີ, ຈຸດໝາຍປາຍທາງ ແລະ ຈຸດເຂົ້າ',
  'Opens after the step before it': 'ເປີດຫຼັງຈາກສຳເລັດຂັ້ນຕອນກ່ອນໜ້າ',
  'TeleTour cases': 'ເອກະສານ TeleTour',
  'All applications': 'ໃບສະໝັກທັງໝົດ',
  'LET’S BEGIN': 'ມາເລີ່ມກັນ',
  'Start an insurance application': 'ເລີ່ມໃບສະໝັກປະກັນໄພ',
  'Create a group trip': 'ສ້າງການເດີນທາງກຸ່ມ',
  'Create a trip draft, then add the insured travellers and choose proposed cover. No policy is issued at this step.':
    'ສ້າງຮ່າງການເດີນທາງ, ຈາກນັ້ນເພີ່ມຜູ້ເອົາປະກັນໄພ ແລະ ເລືອກຄວາມຄຸ້ມຄອງທີ່ສະເໜີ. ຂັ້ນຕອນນີ້ຍັງບໍ່ອອກກົມມະທຳ.',
  'Save the shared trip first. Insurance and TeleTour can then proceed separately. No document is issued at this step.':
    'ບັນທຶກການເດີນທາງຮ່ວມກ່ອນ. ຈາກນັ້ນປະກັນໄພ ແລະ TeleTour ດຳເນີນແຍກກັນໄດ້. ຂັ້ນຕອນນີ້ຍັງບໍ່ອອກເອກະສານ.',
  'Individual travel': 'ການເດີນທາງສ່ວນບຸກຄົນ',
  'Group trip': 'ການເດີນທາງກຸ່ມ',
  'For you and the people travelling with you.': 'ສຳລັບທ່ານ ແລະ ຜູ້ທີ່ເດີນທາງກັບທ່ານ.',
  'Insure the group first, then prepare TeleTour with the same trip and traveller roster.':
    'ເຮັດປະກັນໄພໃຫ້ກຸ່ມກ່ອນ, ຈາກນັ້ນກະກຽມ TeleTour ດ້ວຍການເດີນທາງ ແລະ ລາຍຊື່ຜູ້ເດີນທາງດຽວກັນ.',
  'Planned entry': 'ຈຸດເຂົ້າທີ່ວາງແຜນ',
  Destination: 'ຈຸດໝາຍປາຍທາງ',
  'The place list is unavailable; enter the destination.':
    'ບໍ່ມີລາຍຊື່ສະຖານທີ່; ກະລຸນາປ້ອນຈຸດໝາຍປາຍທາງ.',
  'references are unavailable. Enter details manually.': 'ບໍ່ມີຂໍ້ມູນອ້າງອີງ. ກະລຸນາປ້ອນເອງ.',
  'Planned entry date': 'ວັນທີເຂົ້າທີ່ວາງແຜນ',
  'Planned entry date / requested cover start': 'ວັນທີເຂົ້າ / ວັນເລີ່ມຄວາມຄຸ້ມຄອງທີ່ຂໍ',
  'Planned exit date': 'ວັນທີອອກທີ່ວາງແຜນ',
  'Planned exit date / requested cover end': 'ວັນທີອອກ / ວັນສິ້ນສຸດຄວາມຄຸ້ມຄອງທີ່ຂໍ',
  'Check travel dates': 'ກວດເບິ່ງວັນທີເດີນທາງ',
  'Insurance and TeleTour both use these trip dates.':
    'ປະກັນໄພ ແລະ TeleTour ໃຊ້ວັນທີເດີນທາງນີ້ຮ່ວມກັນ.',
  Cancel: 'ຍົກເລີກ',
  'Continue to group insurance': 'ສືບຕໍ່ໄປປະກັນໄພກຸ່ມ',
  'Start with TeleTour': 'ເລີ່ມດ້ວຍ TeleTour',
  'Continue to cover & travellers': 'ສືບຕໍ່ໄປຄວາມຄຸ້ມຄອງ ແລະ ຜູ້ເດີນທາງ',
  'Requested dates': 'ວັນທີທີ່ຂໍ',
  'Trip type': 'ປະເພດການເດີນທາງ',
  'Group tour': 'ທົວກຸ່ມ',
  'Individual trip': 'ການເດີນທາງສ່ວນບຸກຄົນ',
  'Not recorded': 'ບໍ່ໄດ້ບັນທຶກ',
  'This version is submitted and frozen. To change the trip, create a revision; it opens a new draft before payment.':
    'ສະບັບນີ້ຍື່ນແລ້ວ ແລະ ຖືກລັອກ. ເພື່ອປ່ຽນການເດີນທາງ, ໃຫ້ສ້າງສະບັບແກ້ໄຂ; ມັນຈະເປີດຮ່າງໃໝ່ກ່ອນການຊຳລະເງິນ.',
  'Create a revision to edit': 'ສ້າງສະບັບແກ້ໄຂເພື່ອແກ້ໄຂ',
  'Paid versions stay frozen. A change needs a new application.':
    'ສະບັບທີ່ຊຳລະແລ້ວຖືກລັອກໄວ້. ການປ່ຽນແປງຕ້ອງໃຊ້ໃບສະໝັກໃໝ່.',

  // Journey steps
  Step: 'ຂັ້ນຕອນ',
  'Trip details': 'ລາຍລະອຽດການເດີນທາງ',
  'Cover & travellers': 'ຄວາມຄຸ້ມຄອງ ແລະ ຜູ້ເດີນທາງ',
  'Review & payment': 'ກວດກາ ແລະ ຊຳລະເງິນ',
  ePolicy: 'ກົມມະທຳເອເລັກໂຕຣນິກ',
  Locked: 'ລັອກ',
  'In progress': 'ກຳລັງດຳເນີນ',
  Hide: 'ເຊື່ອງ',
  Edit: 'ແກ້ໄຂ',
  View: 'ເບິ່ງ',
  draft: 'ຮ່າງ',
  'Submitted version': 'ສະບັບທີ່ຍື່ນແລ້ວ',
  'Opens after you submit step 2': 'ເປີດຫຼັງຈາກທ່ານຍື່ນຂັ້ນຕອນທີ 2',
  'Choose cover and get a quote': 'ເລືອກຄວາມຄຸ້ມຄອງ ແລະ ຮັບໃບສະເໜີລາຄາ',
  'terms accepted': 'ຍອມຮັບເງື່ອນໄຂແລ້ວ',
  'quote ready': 'ໃບສະເໜີລາຄາພ້ອມແລ້ວ',
  'Demonstration ePolicy record · no coverage': 'ບັນທຶກກົມມະທຳສາທິດ · ບໍ່ມີຄວາມຄຸ້ມຄອງ',
  'Opens after payment': 'ເປີດຫຼັງການຊຳລະເງິນ',
  'Insurer outcome pending': 'ລໍຖ້າຜົນຈາກບໍລິສັດປະກັນໄພ',
  'Shared trip and roster frozen': 'ການເດີນທາງຮ່ວມ ແລະ ລາຍຊື່ຖືກລັອກແລ້ວ',
  'TeleTour version': 'ສະບັບ TeleTour',
  'uses these': 'ໃຊ້',
  'travellers. You can submit insurance from this trip while review continues. Shared details need a versioned amendment before they can change.':
    'ຜູ້ເດີນທາງເຫຼົ່ານີ້. ທ່ານສາມາດຍື່ນປະກັນໄພຈາກການເດີນທາງນີ້ໃນຂະນະທີ່ການກວດກາດຳເນີນຢູ່. ຂໍ້ມູນຮ່ວມຕ້ອງມີສະບັບແກ້ໄຂກ່ອນຈຶ່ງປ່ຽນໄດ້.',
  'Application checks': 'ການກວດສອບໃບສະໝັກ',
  'Your saved draft passes the application checks.': 'ຮ່າງທີ່ບັນທຶກໄວ້ຜ່ານການກວດສອບແລ້ວ.',
  'Checks apply to the saved draft. Save your changes before submitting.':
    'ການກວດສອບໃຊ້ກັບຮ່າງທີ່ບັນທຶກແລ້ວ. ກະລຸນາບັນທຶກການປ່ຽນແປງກ່ອນຍື່ນ.',
  'I have checked the traveller details and attest to this synthetic submission.':
    'ຂ້ອຍໄດ້ກວດຂໍ້ມູນຜູ້ເດີນທາງແລ້ວ ແລະ ຢືນຢັນການຍື່ນຂໍ້ມູນຈຳລອງນີ້.',
  'Submit frozen version': 'ຍື່ນສະບັບທີ່ລັອກ',
  'This insurance snapshot is frozen. A material change before payment creates a new draft.':
    'ຂໍ້ມູນປະກັນໄພສະບັບນີ້ຖືກລັອກແລ້ວ. ການປ່ຽນແປງສຳຄັນກ່ອນການຊຳລະເງິນຈະສ້າງຮ່າງໃໝ່.',
  Travellers: 'ຜູ້ເດີນທາງ',
  Snapshot: 'ສະບັບບັນທຶກ',
  'Create a revision': 'ສ້າງສະບັບແກ້ໄຂ',
  'Earlier group review': 'ການກວດກາກຸ່ມກ່ອນໜ້າ',
  'This version was submitted under the earlier review-first demonstration flow. Its assigned decisions must finish or the unpaid version must be revised before quoting.':
    'ສະບັບນີ້ຍື່ນພາຍໃຕ້ຂັ້ນຕອນສາທິດແບບກວດກາກ່ອນ. ການຕັດສິນທີ່ມອບໝາຍຕ້ອງສຳເລັດ ຫຼື ສະບັບທີ່ຍັງບໍ່ຊຳລະຕ້ອງຖືກແກ້ໄຂກ່ອນອອກໃບສະເໜີລາຄາ.',
  'Choose proposed cover': 'ເລືອກຄວາມຄຸ້ມຄອງທີ່ສະເໜີ',
  'Planned entry:': 'ຈຸດເຂົ້າທີ່ວາງແຜນ:',
  'Requested cover:': 'ຄວາມຄຸ້ມຄອງທີ່ຂໍ:',
  'traveller(s) in the frozen roster.': 'ຄົນໃນລາຍຊື່ທີ່ລັອກແລ້ວ.',
  'Request a fresh demonstration quote': 'ຂໍໃບສະເໜີລາຄາສາທິດໃໝ່',
  'Get demonstration quote': 'ຮັບໃບສະເໜີລາຄາສາທິດ',
  'Total illustrative premium': 'ຄ່າປະກັນໄພລວມ (ຕົວຢ່າງ)',
  'traveller(s) ·': 'ຄົນ ·',
  'per person · requested dates': 'ຕໍ່ຄົນ · ວັນທີທີ່ຂໍ',
  Expires: 'ໝົດອາຍຸ',
  '· terms': '· ເງື່ອນໄຂ',
  '. No real cover is offered.': '. ບໍ່ມີການສະເໜີຄວາມຄຸ້ມຄອງແທ້.',
  'This quote has expired. Request a fresh quote to continue.':
    'ໃບສະເໜີລາຄານີ້ໝົດອາຍຸແລ້ວ. ຂໍໃບສະເໜີລາຄາໃໝ່ເພື່ອສືບຕໍ່.',
  'I confirm the listed travellers, selected insurer and package, total, and sample terms. I understand this is a demonstration without coverage.':
    'ຂ້ອຍຢືນຢັນລາຍຊື່ຜູ້ເດີນທາງ, ບໍລິສັດປະກັນໄພ ແລະ ແພັກເກດທີ່ເລືອກ, ຍອດລວມ ແລະ ເງື່ອນໄຂຕົວຢ່າງ. ຂ້ອຍເຂົ້າໃຈວ່ານີ້ແມ່ນການສາທິດທີ່ບໍ່ມີຄວາມຄຸ້ມຄອງ.',
  'Accept demonstration terms': 'ຍອມຮັບເງື່ອນໄຂສາທິດ',
  'Choose one payment method · demonstration': 'ເລືອກວິທີຊຳລະເງິນໜຶ່ງ · ສາທິດ',
  Card: 'ບັດ',
  'Legacy demonstration brand': 'ຍີ່ຫໍ້ສາທິດແບບເກົ່າ',
  'No card details are collected here.': 'ບໍ່ມີການເກັບຂໍ້ມູນບັດຢູ່ນີ້.',
  'Lao QR': 'Lao QR',
  'No payable QR is generated.': 'ບໍ່ມີການສ້າງ QR ທີ່ຊຳລະໄດ້.',
  'No payable QR is created and no card details are collected.':
    'ບໍ່ມີການສ້າງ QR ທີ່ຊຳລະໄດ້ ແລະ ບໍ່ມີການເກັບຂໍ້ມູນບັດ.',
  'Create demonstration payment': 'ສ້າງການຊຳລະເງິນສາທິດ',
  'Method:': 'ວິທີ:',
  'Legacy demonstration': 'ການສາທິດແບບເກົ່າ',
  'No money will move. Choose a test outcome.': 'ບໍ່ມີເງິນເຄື່ອນຍ້າຍ. ເລືອກຜົນການທົດສອບ.',
  'Simulate successful payment': 'ຈຳລອງການຊຳລະເງິນສຳເລັດ',
  'Simulate failure': 'ຈຳລອງການລົ້ມເຫຼວ',
  'Payment is simulated. The selected insurer must confirm before any ePolicy can be issued. Choose a test outcome.':
    'ການຊຳລະເງິນເປັນການຈຳລອງ. ບໍລິສັດປະກັນໄພທີ່ເລືອກຕ້ອງຢືນຢັນກ່ອນຈຶ່ງອອກກົມມະທຳໄດ້. ເລືອກຜົນການທົດສອບ.',
  'Demonstration insurer outcome': 'ຜົນຂອງບໍລິສັດປະກັນໄພ (ສາທິດ)',
  'Confirm simulation': 'ຢືນຢັນການຈຳລອງ',
  'Decline simulation': 'ປະຕິເສດການຈຳລອງ',
  'Unknown / timed out': 'ບໍ່ຮູ້ຜົນ / ໝົດເວລາ',
  'Run demonstration bind': 'ດຳເນີນການຮັບປະກັນສາທິດ',
  'Simulation results provide no insurance coverage. A real policy requires authoritative insurer confirmation.':
    'ຜົນການຈຳລອງບໍ່ໃຫ້ຄວາມຄຸ້ມຄອງປະກັນໄພ. ກົມມະທຳແທ້ຕ້ອງມີການຢືນຢັນຢ່າງເປັນທາງການຈາກບໍລິສັດປະກັນໄພ.',
  'Payment simulated · ePolicy issuance pending': 'ຈຳລອງການຊຳລະແລ້ວ · ລໍຖ້າອອກກົມມະທຳ',
  'eTI provisional confirmation. Case reference': 'ການຢືນຢັນຊົ່ວຄາວຂອງ eTI. ເລກອ້າງອີງເອກະສານ',
  '. No insurer policy number or ePolicy is available yet; this is not coverage.':
    '. ຍັງບໍ່ມີເລກກົມມະທຳ ຫຼື ກົມມະທຳເອເລັກໂຕຣນິກ; ນີ້ບໍ່ແມ່ນຄວາມຄຸ້ມຄອງ.',
  'Insurer pre-review is queued in the local portal. External email is not connected.':
    'ການກວດກາເບື້ອງຕົ້ນຂອງບໍລິສັດປະກັນໄພຢູ່ໃນລາຍການຂອງປະຕູໃນເຄື່ອງ. ບໍ່ໄດ້ເຊື່ອມຕໍ່ອີເມວພາຍນອກ.',
  'Insurer pre-review is not assigned yet.': 'ຍັງບໍ່ໄດ້ມອບໝາຍການກວດກາເບື້ອງຕົ້ນໃຫ້ບໍລິສັດປະກັນໄພ.',
  'TeleTour needs correction or has been rejected. Insurance issuance is blocked; payment cancellation or refund needs a separate assessment.':
    'TeleTour ຕ້ອງແກ້ໄຂ ຫຼື ຖືກປະຕິເສດ. ການອອກປະກັນໄພຖືກລະງັບ; ການຍົກເລີກການຊຳລະ ຫຼື ການຄືນເງິນຕ້ອງປະເມີນແຍກຕ່າງຫາກ.',
  'You can continue TeleTour while review is pending.':
    'ທ່ານສາມາດສືບຕໍ່ TeleTour ໃນຂະນະທີ່ລໍຖ້າການກວດກາ.',
  'No insurer policy number or ePolicy is available. This demonstration does not establish coverage.':
    'ບໍ່ມີເລກກົມມະທຳ ຫຼື ກົມມະທຳເອເລັກໂຕຣນິກ. ການສາທິດນີ້ບໍ່ໄດ້ສ້າງຄວາມຄຸ້ມຄອງ.',
  'Demonstration ePolicy record': 'ບັນທຶກກົມມະທຳສາທິດ',
  '· version': '· ສະບັບ',
  '. This record traces the simulated workflow. It is not an ePolicy, a policy number or insurance coverage. Real issuance needs a confirmed bind by the selected insurer and approved eTravel issuance authority.':
    '. ບັນທຶກນີ້ຕິດຕາມຂັ້ນຕອນທີ່ຈຳລອງ. ມັນບໍ່ແມ່ນກົມມະທຳ, ເລກກົມມະທຳ ຫຼື ຄວາມຄຸ້ມຄອງປະກັນໄພ. ການອອກແທ້ຕ້ອງມີການຢືນຢັນຈາກບໍລິສັດປະກັນໄພທີ່ເລືອກ ແລະ ສິດອອກເອກະສານຂອງ eTravel ທີ່ໄດ້ຮັບອະນຸມັດ.',
  'Download workflow record': 'ດາວໂຫຼດບັນທຶກຂັ້ນຕອນ',
  'TeleTour Contract': 'ສັນຍາ TeleTour',
  'Separate group document ·': 'ເອກະສານກຸ່ມແຍກຕ່າງຫາກ ·',
  'Use this trip and roster in the parallel TeleTour workflow.':
    'ໃຊ້ການເດີນທາງ ແລະ ລາຍຊື່ນີ້ໃນຂັ້ນຕອນ TeleTour ຄູ່ຂະໜານ.',
  'Open TeleTour': 'ເປີດ TeleTour',
  Activity: 'ກິດຈະກຳ',
  'Manifest previews': 'ຕົວຢ່າງລາຍຊື່',
  'valid ·': 'ຖືກຕ້ອງ ·',
  error: 'ຂໍ້ຜິດພາດ',
  errors: 'ຂໍ້ຜິດພາດ',
  'applied in draft v': 'ນຳໃຊ້ໃນຮ່າງສະບັບ',
  'not applied': 'ບໍ່ໄດ້ນຳໃຊ້',
  'Selected source rows for this import': 'ແຖວຕົ້ນສະບັບທີ່ເລືອກສຳລັບການນຳເຂົ້ານີ້',
  'Loading older previews…': 'ກຳລັງໂຫຼດຕົວຢ່າງເກົ່າ…',
  'Load older import previews': 'ໂຫຼດຕົວຢ່າງການນຳເຂົ້າເກົ່າ',
  'Could not load older import previews. Try again.':
    'ບໍ່ສາມາດໂຫຼດຕົວຢ່າງການນຳເຂົ້າເກົ່າໄດ້. ລອງໃໝ່.',

  // Audit trail (src/ui/AuditTrail.tsx)
  'Audit trail': 'ປະຫວັດການດຳເນີນງານ',
  Show: 'ສະແດງ',
  'All activity': 'ກິດຈະກຳທັງໝົດ',
  'Application changes': 'ການປ່ຽນແປງໃບສະໝັກ',
  Submissions: 'ການຍື່ນ',
  'Officer reviews': 'ການກວດສອບຂອງເຈົ້າໜ້າທີ່',
  'Quotes, payment and insurer': 'ໃບສະເໜີລາຄາ, ການຊຳລະເງິນ ແລະ ບໍລິສັດປະກັນໄພ',
  'Loading activity…': 'ກຳລັງໂຫຼດກິດຈະກຳ…',
  'No activity recorded for this filter yet.': 'ຍັງບໍ່ມີກິດຈະກຳທີ່ບັນທຶກໄວ້ສຳລັບຕົວກອງນີ້.',
  'Could not load activity. Try again.': 'ບໍ່ສາມາດໂຫຼດກິດຈະກຳໄດ້. ລອງໃໝ່.',
  'Try again': 'ລອງໃໝ່',
  'Load older activity': 'ໂຫຼດກິດຈະກຳເກົ່າ',
  'Loading older activity…': 'ກຳລັງໂຫຼດກິດຈະກຳເກົ່າ…',
  'Could not load older activity. Try again.': 'ບໍ່ສາມາດໂຫຼດກິດຈະກຳເກົ່າໄດ້. ລອງໃໝ່.',

  // Rate card, cover and coverage
  'Proposed packages by cover days': 'ແພັກເກດທີ່ສະເໜີຕາມຈຳນວນມື້ຄຸ້ມຄອງ',
  'The end date must be on or after the start date.':
    'ວັນສິ້ນສຸດຕ້ອງເປັນມື້ດຽວກັນ ຫຼື ຫຼັງວັນເລີ່ມຕົ້ນ.',
  'Cover days and price per person': 'ມື້ຄຸ້ມຄອງ ແລະ ລາຄາຕໍ່ຄົນ',
  'Cover days': 'ມື້ຄຸ້ມຄອງ',
  'Your trip': 'ການເດີນທາງຂອງທ່ານ',
  'Not offered': 'ບໍ່ມີໃຫ້',
  'Proposed demonstration rates only.': 'ອັດຕາສາທິດທີ່ສະເໜີເທົ່ານັ້ນ.',
  'No proposed package for this duration.': 'ບໍ່ມີແພັກເກດທີ່ສະເໜີສຳລັບໄລຍະນີ້.',
  'Where each part stands': 'ແຕ່ລະສ່ວນຢູ່ຂັ້ນຕອນໃດ',
  'Each part has its own status and source. Only the selected insurer can confirm a real policy.':
    'ແຕ່ລະສ່ວນມີສະຖານະ ແລະ ແຫຼ່ງທີ່ມາຂອງຕົນ. ມີແຕ່ບໍລິສັດປະກັນໄພທີ່ເລືອກເທົ່ານັ້ນທີ່ຢືນຢັນກົມມະທຳແທ້ໄດ້.',
  '· updated': '· ອັບເດດ',
  'Next:': 'ຕໍ່ໄປ:',
  'Choose one insurer · demonstration': 'ເລືອກບໍລິສັດປະກັນໄພໜຶ່ງ · ສາທິດ',
  'A–E are placeholders with the same proposed price and benefits; no insurer offer or logo is approved.':
    'A–E ເປັນຕົວແທນທີ່ມີລາຄາ ແລະ ຜົນປະໂຫຍດທີ່ສະເໜີຄືກັນ; ບໍ່ມີຂໍ້ສະເໜີ ຫຼື ໂລໂກ້ຂອງບໍລິສັດໃດໄດ້ຮັບອະນຸມັດ.',
  'Choose one package': 'ເລືອກແພັກເກດໜຶ່ງ',
  'Gold is selected by default. Dates highlight the matching price band.':
    'Gold ຖືກເລືອກໄວ້ກ່ອນ. ວັນທີຈະເນັ້ນຂັ້ນລາຄາທີ່ກົງກັນ.',
  'day band ·': 'ຂັ້ນມື້ ·',
  'per person': 'ຕໍ່ຄົນ',
  'Unavailable for these dates': 'ບໍ່ມີສຳລັບວັນທີເຫຼົ່ານີ້',
  'Check the entry and exit dates': 'ກວດເບິ່ງວັນທີເຂົ້າ ແລະ ອອກ',
  '· Estimated total': '· ຍອດລວມໂດຍປະມານ',
  'Proposed package coverage details': 'ລາຍລະອຽດຄວາມຄຸ້ມຄອງຂອງແພັກເກດທີ່ສະເໜີ',
  '· proposed coverage details': '· ລາຍລະອຽດຄວາມຄຸ້ມຄອງທີ່ສະເໜີ',
  'Proposed · not coverage': 'ສະເໜີ · ບໍ່ແມ່ນຄວາມຄຸ້ມຄອງ',
  'No proposed demonstration package covers the selected dates.':
    'ບໍ່ມີແພັກເກດສາທິດທີ່ຄຸ້ມຄອງວັນທີທີ່ເລືອກ.',
  'Terms and exclusions:': 'ເງື່ອນໄຂ ແລະ ຂໍ້ຍົກເວັ້ນ:',
  'Proposal version': 'ສະບັບຂໍ້ສະເໜີ',
  '. Requested dates are not confirmed cover dates.': '. ວັນທີທີ່ຂໍຍັງບໍ່ແມ່ນວັນຄຸ້ມຄອງທີ່ຢືນຢັນ.',
  'Requested dates are not confirmed cover dates. The insurer determines the actual policy period.':
    'ວັນທີທີ່ຂໍຍັງບໍ່ແມ່ນວັນຄຸ້ມຄອງທີ່ຢືນຢັນ. ບໍລິສັດປະກັນໄພເປັນຜູ້ກຳນົດໄລຍະກົມມະທຳຕົວຈິງ.',
  'Saving…': 'ກຳລັງບັນທຶກ…',
  'Save trip details': 'ບັນທຶກລາຍລະອຽດການເດີນທາງ',
  Cover: 'ຄວາມຄຸ້ມຄອງ',
  'Trip and cover': 'ການເດີນທາງ ແລະ ຄວາມຄຸ້ມຄອງ',
  'Trip:': 'ການເດີນທາງ:',
  '. Change it in step 1.': '. ປ່ຽນໄດ້ໃນຂັ້ນຕອນທີ 1.',

  // Travellers and manifest
  'Traveller details': 'ຂໍ້ມູນຜູ້ເດີນທາງ',
  'Enter names as they appear on the travel document.': 'ປ້ອນຊື່ຕາມທີ່ປາກົດໃນເອກະສານເດີນທາງ.',
  Traveller: 'ຜູ້ເດີນທາງ',
  'Example only · not saved': 'ຕົວຢ່າງເທົ່ານັ້ນ · ບໍ່ໄດ້ບັນທຶກ',
  'Example traveller table': 'ຕາຕະລາງຜູ້ເດີນທາງຕົວຢ່າງ',
  'Full name': 'ຊື່ ແລະ ນາມສະກຸນ',
  Nationality: 'ສັນຊາດ',
  'Date of birth': 'ວັນເດືອນປີເກີດ',
  'Travel document number': 'ເລກທີເອກະສານເດີນທາງ',
  PERSON: 'ບຸກຄົນ',
  'Remove traveller': 'ລຶບຜູ້ເດີນທາງ',
  'Use a synthetic value such as TEST-001.': 'ໃຊ້ຄ່າຈຳລອງ ເຊັ່ນ TEST-001.',
  'Traveller pages': 'ໜ້າຜູ້ເດີນທາງ',
  'Traveller page': 'ໜ້າຜູ້ເດີນທາງ',
  'Add traveller': 'ເພີ່ມຜູ້ເດີນທາງ',
  'Download CSV template': 'ດາວໂຫຼດແມ່ແບບ CSV',
  'Manifest preview:': 'ຕົວຢ່າງລາຍຊື່:',
  'Import a CSV or XLSX manifest': 'ນຳເຂົ້າລາຍຊື່ CSV ຫຼື XLSX',
  'Preview up to 1,000 rows before replacing your draft manifest. Nothing is saved until you choose Save draft.':
    'ເບິ່ງຕົວຢ່າງໄດ້ເຖິງ 1,000 ແຖວ ກ່ອນແທນລາຍຊື່ໃນຮ່າງ. ບໍ່ມີຫຍັງຖືກບັນທຶກຈົນກວ່າທ່ານເລືອກ ບັນທຶກຮ່າງ.',
  'CSV or XLSX file': 'ໄຟລ໌ CSV ຫຼື XLSX',
  'Or paste CSV': 'ຫຼື ວາງ CSV',
  'Preview manifest': 'ເບິ່ງຕົວຢ່າງລາຍຊື່',
  'valid rows ·': 'ແຖວຖືກຕ້ອງ ·',
  'Manifest error pages': 'ໜ້າຂໍ້ຜິດພາດຂອງລາຍຊື່',
  Errors: 'ຂໍ້ຜິດພາດ',
  'Previous errors': 'ຂໍ້ຜິດພາດກ່ອນໜ້າ',
  'Next errors': 'ຂໍ້ຜິດພາດຕໍ່ໄປ',
  'Download error report': 'ດາວໂຫຼດລາຍງານຂໍ້ຜິດພາດ',
  'Replace draft manifest with these rows': 'ແທນລາຍຊື່ໃນຮ່າງດ້ວຍແຖວເຫຼົ່ານີ້',
  'Valid rows to apply': 'ແຖວຖືກຕ້ອງທີ່ຈະນຳໃຊ້',
  'Choose the valid rows that will replace the draft manifest. Invalid and unselected rows will stay out.':
    'ເລືອກແຖວທີ່ຖືກຕ້ອງເພື່ອແທນລາຍຊື່ໃນຮ່າງ. ແຖວທີ່ບໍ່ຖືກຕ້ອງ ແລະ ບໍ່ໄດ້ເລືອກຈະບໍ່ຖືກນຳໃຊ້.',
  'Select source row': 'ເລືອກແຖວຕົ້ນສະບັບ',
  'Source row': 'ແຖວຕົ້ນສະບັບ',
  'Valid manifest row pages': 'ໜ້າແຖວລາຍຊື່ທີ່ຖືກຕ້ອງ',
  'Valid rows': 'ແຖວຖືກຕ້ອງ',
  'Previous valid rows': 'ແຖວຖືກຕ້ອງກ່ອນໜ້າ',
  'Next valid rows': 'ແຖວຖືກຕ້ອງຕໍ່ໄປ',
  'Select all valid rows': 'ເລືອກແຖວຖືກຕ້ອງທັງໝົດ',
  None: 'ບໍ່ມີ',
  'Confirm and replace draft with': 'ຢືນຢັນ ແລະ ແທນຮ່າງດ້ວຍ',
  'selected valid rows': 'ແຖວຖືກຕ້ອງທີ່ເລືອກ',
  'Your draft is private to this workspace.': 'ຮ່າງຂອງທ່ານເປັນສ່ວນຕົວໃນພື້ນທີ່ນີ້.',
  'Save draft': 'ບັນທຶກຮ່າງ',
  'Select a country': 'ເລືອກປະເທດ',
  'Neighbouring countries': 'ປະເທດໃກ້ຄຽງ',
  'All countries': 'ປະເທດທັງໝົດ',

  // TeleTour (group)
  'TeleTour is available only for group trips.': 'TeleTour ມີສຳລັບການເດີນທາງກຸ່ມເທົ່ານັ້ນ.',
  'Open insurance': 'ເປີດປະກັນໄພ',
  'Shared trip and traveller roster': 'ການເດີນທາງ ແລະ ລາຍຊື່ຜູ້ເດີນທາງຮ່ວມ',
  traveller: 'ຜູ້ເດີນທາງ',
  travellers: 'ຜູ້ເດີນທາງ',
  'These case details are reused by insurance and TeleTour. Each submission freezes its own workflow snapshot; neither snapshot is an issued policy or permit.':
    'ຂໍ້ມູນເອກະສານນີ້ໃຊ້ຮ່ວມກັນລະຫວ່າງປະກັນໄພ ແລະ TeleTour. ການຍື່ນແຕ່ລະຄັ້ງລັອກສະບັບຂອງຕົນ; ບໍ່ມີສະບັບໃດເປັນກົມມະທຳ ຫຼື ໃບອະນຸຍາດທີ່ອອກແລ້ວ.',
  // Group insurance readiness (pending linguistic review)
  'Step 1 · Group insurance': 'ຂັ້ນຕອນ 1 · ປະກັນໄພກຸ່ມ',
  'Group insurance': 'ປະກັນໄພກຸ່ມ',
  'Open group insurance': 'ເປີດປະກັນໄພກຸ່ມ',
  'Continue group insurance': 'ສືບຕໍ່ປະກັນໄພກຸ່ມ',
  'Choose an insurer and package, then pay for the group.':
    'ເລືອກບໍລິສັດປະກັນໄພ ແລະ ແພັກເກດ, ຈາກນັ້ນຊຳລະເງິນໃຫ້ກຸ່ມ.',
  'Quote accepted. Complete payment for the group.':
    'ຍອມຮັບໃບສະເໜີລາຄາແລ້ວ. ກະລຸນາຊຳລະເງິນໃຫ້ກຸ່ມ.',
  'Payment received (demo). The selected insurer confirms after TeleTour approval.':
    'ໄດ້ຮັບການຊຳລະແລ້ວ (ສາທິດ). ບໍລິສັດປະກັນໄພທີ່ເລືອກຈະຢືນຢັນຫຼັງ TeleTour ຖືກອະນຸມັດ.',
  'Insurer confirmed (demo). No real coverage exists.':
    'ບໍລິສັດປະກັນໄພຢືນຢັນແລ້ວ (ສາທິດ). ບໍ່ມີຄວາມຄຸ້ມຄອງແທ້.',
  'Planned rule: Tourism and Public Security will approve TeleTour only for an insured group. This demonstration does not enforce it yet.':
    'ກົດທີ່ວາງແຜນ: ກະຊວງທ່ອງທ່ຽວ ແລະ ກະຊວງປ້ອງກັນຄວາມສະຫງົບ ຈະອະນຸມັດ TeleTour ສະເພາະກຸ່ມທີ່ມີປະກັນໄພ. ການສາທິດນີ້ຍັງບໍ່ບັງຄັບໃຊ້.',
  'Group insurance when submitted': 'ປະກັນໄພກຸ່ມ ຕອນຍື່ນ',
  'Planned rule: approve TeleTour only for an insured group. Not enforced in this demonstration; no stage here is coverage.':
    'ກົດທີ່ວາງແຜນ: ອະນຸມັດ TeleTour ສະເພາະກຸ່ມທີ່ມີປະກັນໄພ. ຍັງບໍ່ບັງຄັບໃຊ້ໃນການສາທິດນີ້; ບໍ່ມີຂັ້ນຕອນໃດໃນນີ້ເປັນຄວາມຄຸ້ມຄອງ.',
  'Quote accepted': 'ຍອມຮັບໃບສະເໜີລາຄາແລ້ວ',
  'Paid · awaiting insurer': 'ຊຳລະແລ້ວ · ລໍຖ້າບໍລິສັດປະກັນໄພ',
  'Not recorded (older version)': 'ບໍ່ໄດ້ບັນທຶກ (ສະບັບເກົ່າ)',
  'Edit shared trip and travellers': 'ແກ້ໄຂການເດີນທາງ ແລະ ຜູ້ເດີນທາງຮ່ວມ',
  'Save at least one traveller in the shared roster before submitting TeleTour.':
    'ບັນທຶກຜູ້ເດີນທາງຢ່າງໜ້ອຍໜຶ່ງຄົນໃນລາຍຊື່ຮ່ວມກ່ອນຍື່ນ TeleTour.',
  'This paid or bound group needs reconciliation before another TeleTour version can be submitted. Payment cancellation or refund requires separate assessment. No coverage or permit is established by this demonstration.':
    'ກຸ່ມທີ່ຊຳລະ ຫຼື ຮັບປະກັນແລ້ວນີ້ຕ້ອງກວດສອບກ່ອນຍື່ນ TeleTour ສະບັບໃໝ່. ການຍົກເລີກການຊຳລະ ຫຼື ການຄືນເງິນຕ້ອງປະເມີນແຍກ. ການສາທິດນີ້ບໍ່ສ້າງຄວາມຄຸ້ມຄອງ ຫຼື ໃບອະນຸຍາດ.',
  'This legacy review version must finish or be revised before a new TeleTour submission.':
    'ສະບັບກວດກາແບບເກົ່ານີ້ຕ້ອງສຳເລັດ ຫຼື ແກ້ໄຂກ່ອນຍື່ນ TeleTour ໃໝ່.',
  'Traveller verification QR': 'QR ຢັ້ງຢືນຜູ້ເດີນທາງ',
  'Each traveller has one QR showing separate insurance and TeleTour demonstration statuses. Share only with an authorised person. No real coverage or permit is created.':
    'ຜູ້ເດີນທາງແຕ່ລະຄົນມີ QR ໜຶ່ງອັນທີ່ສະແດງສະຖານະສາທິດຂອງປະກັນໄພ ແລະ TeleTour ແຍກກັນ. ແບ່ງປັນໃຫ້ຜູ້ມີສິດເທົ່ານັ້ນ. ບໍ່ມີຄວາມຄຸ້ມຄອງ ຫຼື ໃບອະນຸຍາດແທ້ເກີດຂຶ້ນ.',
  '. An insurer policy number appears only after authoritative issuance.':
    '. ເລກກົມມະທຳຈະປາກົດພຽງແຕ່ຫຼັງການອອກຢ່າງເປັນທາງການ.',
  'Prepare traveller QR': 'ກະກຽມ QR ຜູ້ເດີນທາງ',
  'Ask a submitter in this workspace to prepare the traveller QR.':
    'ຂໍໃຫ້ຜູ້ຍື່ນໃນພື້ນທີ່ນີ້ກະກຽມ QR ຜູ້ເດີນທາງ.',
  'Traveller QR pages': 'ໜ້າ QR ຜູ້ເດີນທາງ',
  'Traveller QR page': 'ໜ້າ QR ຜູ້ເດີນທາງ',
  'Previous travellers': 'ຜູ້ເດີນທາງກ່ອນໜ້າ',
  'Next travellers': 'ຜູ້ເດີນທາງຕໍ່ໄປ',
  'Verification QR for': 'QR ຢັ້ງຢືນສຳລັບ',
  'Open dual-status verification': 'ເປີດການຢັ້ງຢືນສອງສະຖານະ',
  'Vehicle assignment pages': 'ໜ້າການມອບໝາຍພາຫະນະ',
  'Vehicle assignment page': 'ໜ້າການມອບໝາຍພາຫະນະ',
  'SEPARATE GROUP WORKFLOW': 'ຂັ້ນຕອນກຸ່ມແຍກຕ່າງຫາກ',
  'Plan and evidence': 'ແຜນ ແລະ ຫຼັກຖານ',
  'The shared trip and': 'ການເດີນທາງຮ່ວມ ແລະ',
  'are reused. Each TeleTour submission creates a separate immutable version. Local reviewer decisions are demonstrations, not government permits.':
    'ຖືກນຳໃຊ້ຄືນ. ການຍື່ນ TeleTour ແຕ່ລະຄັ້ງສ້າງສະບັບແຍກທີ່ປ່ຽນບໍ່ໄດ້. ການຕັດສິນຂອງຜູ້ກວດກາໃນເຄື່ອງເປັນການສາທິດ, ບໍ່ແມ່ນໃບອະນຸຍາດຂອງລັດ.',
  '· snapshot': '· ສະບັບບັນທຶກ',
  Tourism: 'ການທ່ອງທ່ຽວ',
  'Public security': 'ປ້ອງກັນຄວາມສະຫງົບ',
  'Awaiting assigned reviewer': 'ລໍຖ້າຜູ້ກວດກາທີ່ໄດ້ຮັບມອບໝາຍ',
  'Only a submitter in this workspace can submit a TeleTour version.':
    'ມີແຕ່ຜູ້ຍື່ນໃນພື້ນທີ່ນີ້ເທົ່ານັ້ນທີ່ຍື່ນສະບັບ TeleTour ໄດ້.',
  'Entry checkpoint · frozen with insurance': 'ດ່ານເຂົ້າ · ລັອກພ້ອມປະກັນໄພ',
  Entry: 'ເຂົ້າ',
  Exit: 'ອອກ',
  'Border references are unavailable. Enter checkpoint details manually.':
    'ບໍ່ມີຂໍ້ມູນອ້າງອີງດ່ານ. ກະລຸນາປ້ອນຂໍ້ມູນດ່ານເອງ.',
  'Licence declarations · unverified': 'ການແຈ້ງໃບອະນຸຍາດ · ຍັງບໍ່ໄດ້ຢັ້ງຢືນ',
  'References are checked locally for completeness and dates only. They are not authority verified.':
    'ເລກອ້າງອີງຖືກກວດໃນເຄື່ອງສະເພາະຄວາມຄົບຖ້ວນ ແລະ ວັນທີ. ບໍ່ໄດ້ຮັບການຢັ້ງຢືນຈາກເຈົ້າໜ້າທີ່.',
  Company: 'ບໍລິສັດ',
  Guide: 'ໄກດ໌',
  licence: 'ໃບອະນຸຍາດ',
  'Licence reference': 'ເລກອ້າງອີງໃບອະນຸຍາດ',
  'Valid until': 'ໃຊ້ໄດ້ຮອດ',
  'Legacy vehicle licence': 'ໃບອະນຸຍາດພາຫະນະແບບເກົ່າ',
  'This historical roster has no stable traveller IDs. Its single vehicle declaration remains available for an amendment.':
    'ລາຍຊື່ເກົ່ານີ້ບໍ່ມີລະຫັດຜູ້ເດີນທາງທີ່ຄົງທີ່. ການແຈ້ງພາຫະນະດຽວຂອງມັນຍັງໃຊ້ສຳລັບການແກ້ໄຂໄດ້.',
  'Passenger capacity': 'ຈຳນວນບ່ອນນັ່ງ',
  'Vehicles and traveller assignments': 'ພາຫະນະ ແລະ ການມອບໝາຍຜູ້ເດີນທາງ',
  'travellers assigned. Each traveller must have one vehicle; capacity is checked per vehicle.':
    'ຜູ້ເດີນທາງໄດ້ຮັບມອບໝາຍແລ້ວ. ຜູ້ເດີນທາງແຕ່ລະຄົນຕ້ອງມີພາຫະນະໜຶ່ງຄັນ; ກວດຈຳນວນບ່ອນນັ່ງຕາມແຕ່ລະຄັນ.',
  'Add vehicle': 'ເພີ່ມພາຫະນະ',
  Vehicle: 'ພາຫະນະ',
  assigned: 'ມອບໝາຍແລ້ວ',
  'Remove empty vehicle': 'ລຶບພາຫະນະທີ່ວ່າງ',
  'Redistribute roster and remove unused vehicles': 'ຈັດລາຍຊື່ໃໝ່ ແລະ ລຶບພາຫະນະທີ່ບໍ່ໃຊ້',
  'seats for': 'ບ່ອນນັ່ງສຳລັບ',
  'travellers. Replaces draft assignments in roster order and removes vehicles left empty. Review before submission.':
    'ຜູ້ເດີນທາງ. ແທນການມອບໝາຍໃນຮ່າງຕາມລຳດັບລາຍຊື່ ແລະ ລຶບພາຫະນະທີ່ວ່າງ. ກວດກ່ອນຍື່ນ.',
  '· document ending': '· ເອກະສານລົງທ້າຍດ້ວຍ',
  'Vehicle for traveller': 'ພາຫະນະສຳລັບຜູ້ເດີນທາງ',
  'Select vehicle': 'ເລືອກພາຫະນະ',
  'Daily travel plan': 'ແຜນການເດີນທາງປະຈຳວັນ',
  'Route, meals, stay and shopping for every travel day.':
    'ເສັ້ນທາງ, ອາຫານ, ທີ່ພັກ ແລະ ການຊື້ເຄື່ອງ ສຳລັບທຸກມື້ເດີນທາງ.',
  'Generate days': 'ສ້າງມື້',
  Accommodation: 'ທີ່ພັກ',
  'Accommodation location': 'ສະຖານທີ່ພັກ',
  'Review TeleTour version': 'ກວດສະບັບ TeleTour',
  'Confirm the shared trip, roster and declared evidence. Submission freezes this version for separate Tourism and Public Security demonstration review.':
    'ຢືນຢັນການເດີນທາງຮ່ວມ, ລາຍຊື່ ແລະ ຫຼັກຖານທີ່ແຈ້ງ. ການຍື່ນຈະລັອກສະບັບນີ້ ເພື່ອການກວດກາສາທິດຂອງການທ່ອງທ່ຽວ ແລະ ປ້ອງກັນຄວາມສະຫງົບແຍກກັນ.',
  'Trip and dates': 'ການເດີນທາງ ແລະ ວັນທີ',
  'Border of Access · planned entry and exit': 'ດ່ານເຂົ້າ-ອອກ · ຈຸດເຂົ້າ ແລະ ອອກທີ່ວາງແຜນ',
  '· reference IDs': '· ລະຫັດອ້າງອີງ',
  '; catalog only': '; ຈາກລາຍການເທົ່ານັ້ນ',
  'Traveller roster ·': 'ລາຍຊື່ຜູ້ເດີນທາງ ·',
  'travellers assigned across': 'ຜູ້ເດີນທາງ ມອບໝາຍໃນ',
  'vehicles.': 'ພາຫະນະ.',
  '· valid until': '· ໃຊ້ໄດ້ຮອດ',
  'seats ·': 'ບ່ອນນັ່ງ ·',
  'Legacy vehicle': 'ພາຫະນະແບບເກົ່າ',
  seats: 'ບ່ອນນັ່ງ',
  'Route:': 'ເສັ້ນທາງ:',
  'Meals:': 'ອາຫານ:',
  'Accommodation:': 'ທີ່ພັກ:',
  'Location:': 'ສະຖານທີ່:',
  '· reference': '· ເລກອ້າງອີງ',
  'Shopping:': 'ການຊື້ເຄື່ອງ:',
  'This is a local demonstration submission. Licence declarations and reviewer decisions are not government verification or a permit.':
    'ນີ້ແມ່ນການຍື່ນສາທິດໃນເຄື່ອງ. ການແຈ້ງໃບອະນຸຍາດ ແລະ ການຕັດສິນຂອງຜູ້ກວດກາບໍ່ແມ່ນການຢັ້ງຢືນ ຫຼື ໃບອະນຸຍາດຂອງລັດ.',
  'Edit details': 'ແກ້ໄຂລາຍລະອຽດ',
  'Confirm and submit version': 'ຢືນຢັນ ແລະ ຍື່ນສະບັບ',

  // Insurer workspace
  'LOCAL INSURER WORKSPACE': 'ພື້ນທີ່ບໍລິສັດປະກັນໄພໃນເຄື່ອງ',
  'Insurer pre-review queue': 'ລາຍການກວດກາເບື້ອງຕົ້ນຂອງບໍລິສັດປະກັນໄພ',
  'Paid group demonstrations assigned to this insurer. A task is not a bind or policy.':
    'ກຸ່ມສາທິດທີ່ຊຳລະແລ້ວ ມອບໝາຍໃຫ້ບໍລິສັດນີ້. ວຽກບໍ່ແມ່ນການຮັບປະກັນ ຫຼື ກົມມະທຳ.',
  'No external notification sent': 'ບໍ່ໄດ້ສົ່ງການແຈ້ງເຕືອນພາຍນອກ',
  'These tasks and notification records stay inside the local demonstration.':
    'ວຽກ ແລະ ບັນທຶກການແຈ້ງເຕືອນເຫຼົ່ານີ້ຢູ່ພາຍໃນການສາທິດໃນເຄື່ອງ.',
  'demonstration total': 'ຍອດລວມສາທິດ',
  Queued: 'ຢູ່ໃນລາຍການ',
  'No pre-review tasks': 'ບໍ່ມີວຽກກວດກາເບື້ອງຕົ້ນ',
  'Paid group demonstrations assigned to this insurer will appear here.':
    'ກຸ່ມສາທິດທີ່ຊຳລະແລ້ວ ແລະ ມອບໝາຍໃຫ້ບໍລິສັດນີ້ຈະສະແດງຢູ່ນີ້.',

  // Profile
  'Keep contact details current. Declarations are not verified documents.':
    'ຮັກສາຂໍ້ມູນຕິດຕໍ່ໃຫ້ເປັນປັດຈຸບັນ. ການແຈ້ງບໍ່ແມ່ນເອກະສານທີ່ຢັ້ງຢືນແລ້ວ.',
  'Profile could not load. Try again.': 'ບໍ່ສາມາດໂຫຼດໂປຣໄຟລ໌ໄດ້. ລອງໃໝ່.',
  Retry: 'ລອງໃໝ່',
  'Loading profile…': 'ກຳລັງໂຫຼດໂປຣໄຟລ໌…',
  'Profile details': 'ຂໍ້ມູນໂປຣໄຟລ໌',
  Version: 'ສະບັບ',
  '· Changes are saved as a new version.': '· ການປ່ຽນແປງຈະຖືກບັນທຶກເປັນສະບັບໃໝ່.',
  'Save profile': 'ບັນທຶກໂປຣໄຟລ໌',
  'Legal company name': 'ຊື່ບໍລິສັດຕາມກົດໝາຍ',
  'Registration reference': 'ເລກທະບຽນ',
  'Preferred name': 'ຊື່ທີ່ຕ້ອງການ',
  'Contact email': 'ອີເມວຕິດຕໍ່',
  'Contact phone': 'ເບີໂທຕິດຕໍ່',

  // Officer review
  'ASSIGNED CASES ONLY': 'ສະເພາະເອກະສານທີ່ໄດ້ຮັບມອບໝາຍ',
  'Tourism review desk': 'ໂຕະກວດກາດ້ານການທ່ອງທ່ຽວ',
  'Security review desk': 'ໂຕະກວດກາດ້ານຄວາມສະຫງົບ',
  'assigned versions · page': 'ສະບັບທີ່ມອບໝາຍ · ໜ້າ',
  'shown. Each decision applies to one frozen version.':
    'ທີ່ສະແດງ. ການຕັດສິນແຕ່ລະຄັ້ງໃຊ້ກັບສະບັບທີ່ລັອກແລ້ວໜຶ່ງສະບັບ.',
  'Review status': 'ສະຖານະການກວດກາ',
  'All assigned': 'ທີ່ມອບໝາຍທັງໝົດ',
  'Pending this stage': 'ລໍຖ້າຂັ້ນຕອນນີ້',
  'Decided this stage': 'ຕັດສິນແລ້ວໃນຂັ້ນຕອນນີ້',
  'Find assigned case': 'ຊອກຫາເອກະສານທີ່ມອບໝາຍ',
  'Clear reference': 'ລ້າງເລກອ້າງອີງ',
  'Back to assigned queue': 'ກັບໄປລາຍການທີ່ມອບໝາຍ',
  'Destination:': 'ຈຸດໝາຍປາຍທາງ:',
  'Planned entry Border of Access:': 'ດ່ານເຂົ້າທີ່ວາງແຜນ:',
  'Planned exit Border of Access:': 'ດ່ານອອກທີ່ວາງແຜນ:',
  'Travellers · permitted fields': 'ຜູ້ເດີນທາງ · ຂໍ້ມູນທີ່ອະນຸຍາດ',
  'Licence declarations': 'ການແຈ້ງໃບອະນຸຍາດ',
  'Vehicle · valid until': 'ພາຫະນະ · ໃຊ້ໄດ້ຮອດ',
  'seats · travellers': 'ບ່ອນນັ່ງ · ຜູ້ເດີນທາງ',
  Itinerary: 'ແຜນການເດີນທາງ',
  '· Stay:': '· ທີ່ພັກ:',
  '· Shopping:': '· ການຊື້ເຄື່ອງ:',
  '· Location:': '· ສະຖານທີ່:',
  '· village': '· ບ້ານ',
  'Snapshot:': 'ສະບັບບັນທຶກ:',
  'Your stage decision': 'ການຕັດສິນຂອງທ່ານໃນຂັ້ນຕອນນີ້',
  'Demonstration review': 'ການກວດກາສາທິດ',
  'This action does not record an official ministry approval.':
    'ການດຳເນີນການນີ້ບໍ່ໄດ້ບັນທຶກການອະນຸມັດຢ່າງເປັນທາງການຂອງກະຊວງ.',
  'An immutable decision has been recorded for this stage.':
    'ໄດ້ບັນທຶກການຕັດສິນທີ່ປ່ຽນບໍ່ໄດ້ສຳລັບຂັ້ນຕອນນີ້ແລ້ວ.',
  'Waiting for the tourism stage to complete. You cannot decide this stage yet.':
    'ລໍຖ້າຂັ້ນຕອນການທ່ອງທ່ຽວສຳເລັດ. ທ່ານຍັງຕັດສິນຂັ້ນຕອນນີ້ບໍ່ໄດ້.',
  'Check before recording': 'ກວດກ່ອນບັນທຶກ',
  Outcome: 'ຜົນ',
  'What happens': 'ສິ່ງທີ່ຈະເກີດຂຶ້ນ',
  Reason: 'ເຫດຜົນ',
  'The decision is permanent for version': 'ການຕັດສິນເປັນການຖາວອນສຳລັບສະບັບ',
  '. It cannot be edited after you record it.': '. ບໍ່ສາມາດແກ້ໄຂໄດ້ຫຼັງຈາກບັນທຶກ.',
  'Record decision for version': 'ບັນທຶກການຕັດສິນສຳລັບສະບັບ',
  'Change decision': 'ປ່ຽນການຕັດສິນ',
  'Record a clear reason. Do not include raw identity numbers.':
    'ບັນທຶກເຫດຜົນທີ່ຊັດເຈນ. ຢ່າໃສ່ເລກປະຈຳຕົວຕົວຈິງ.',
  'Review decision': 'ກວດການຕັດສິນ',
  'Decision recorded. Find this version under Decided this stage.':
    'ບັນທຶກການຕັດສິນແລ້ວ. ຊອກສະບັບນີ້ໄດ້ທີ່ ຕັດສິນແລ້ວໃນຂັ້ນຕອນນີ້.',
  'No versions on this page': 'ບໍ່ມີສະບັບໃນໜ້ານີ້',
  'No assigned case matches this reference': 'ບໍ່ມີເອກະສານທີ່ມອບໝາຍກົງກັບເລກອ້າງອີງນີ້',
  'You’re all caught up': 'ທ່ານກວດຄົບທຸກລາຍການແລ້ວ',
  'Use Previous to return to assigned versions.': 'ໃຊ້ ກ່ອນໜ້າ ເພື່ອກັບໄປສະບັບທີ່ມອບໝາຍ.',
  'Check the reference or clear the filter. Unassigned cases remain private.':
    'ກວດເລກອ້າງອີງ ຫຼື ລ້າງຕົວກັ່ນຕອງ. ເອກະສານທີ່ບໍ່ໄດ້ມອບໝາຍຍັງເປັນສ່ວນຕົວ.',
  'Assigned submitted snapshots will appear here. Unassigned cases remain private.':
    'ສະບັບທີ່ຍື່ນແລ້ວ ແລະ ມອບໝາຍຈະສະແດງຢູ່ນີ້. ເອກະສານທີ່ບໍ່ໄດ້ມອບໝາຍຍັງເປັນສ່ວນຕົວ.',
  'Awaiting your decision': 'ລໍຖ້າການຕັດສິນຂອງທ່ານ',

  // Verification
  'Back to applications': 'ກັບໄປໃບສະໝັກ',
  'LOCAL DEMONSTRATION': 'ການສາທິດໃນເຄື່ອງ',
  'Traveller verification': 'ການຢັ້ງຢືນຜູ້ເດີນທາງ',
  'Two independent statuses for one traveller QR': 'ສອງສະຖານະແຍກກັນສຳລັບ QR ຜູ້ເດີນທາງໜຶ່ງ',
  'Checking this reference…': 'ກຳລັງກວດເລກອ້າງອີງນີ້…',
  'No real coverage or permit': 'ບໍ່ມີຄວາມຄຸ້ມຄອງ ຫຼື ໃບອະນຸຍາດແທ້',
  'This local demonstration cannot verify an insurer policy or government permit.':
    'ການສາທິດໃນເຄື່ອງນີ້ບໍ່ສາມາດຢັ້ງຢືນກົມມະທຳ ຫຼື ໃບອະນຸຍາດຂອງລັດໄດ້.',
  INSURANCE: 'ປະກັນໄພ',
  'TELETOUR CONTRACT': 'ສັນຍາ TELETOUR',
  'Insurance status': 'ສະຖານະປະກັນໄພ',
  'TeleTour status': 'ສະຖານະ TeleTour',
  Checked: 'ກວດແລ້ວ',

  // Place and border pickers
  'place list unavailable': 'ບໍ່ມີລາຍຊື່ສະຖານທີ່',
  'place list loading': 'ກຳລັງໂຫຼດລາຍຊື່ສະຖານທີ່',
  '; manual text remains available.': '; ຍັງປ້ອນເອງໄດ້.',
  '· Lao administrative location': '· ທີ່ຕັ້ງທາງການປົກຄອງລາວ',
  'Manual / unknown': 'ປ້ອນເອງ / ບໍ່ຮູ້',
  'Reference only. This selection does not confirm an official address or permit.':
    'ອ້າງອີງເທົ່ານັ້ນ. ການເລືອກນີ້ບໍ່ໄດ້ຢືນຢັນທີ່ຢູ່ ຫຼື ໃບອະນຸຍາດທາງການ.',
  '· Border of Access': '· ດ່ານເຂົ້າ',
  'Manual / unknown checkpoint': 'ດ່ານປ້ອນເອງ / ບໍ່ຮູ້',
  'checkpoint detail': 'ລາຍລະອຽດດ່ານ',
  'Planned access point only; not an actual border crossing or visa decision.':
    'ຈຸດເຂົ້າທີ່ວາງແຜນເທົ່ານັ້ນ; ບໍ່ແມ່ນການຂ້າມດ່ານຕົວຈິງ ຫຼື ການຕັດສິນວີຊາ.',

  // Statuses (lib label)
  'Tourism review': 'ການກວດກາດ້ານການທ່ອງທ່ຽວ',
  'Security review': 'ການກວດກາດ້ານຄວາມສະຫງົບ',
  'Needs correction': 'ຕ້ອງແກ້ໄຂ',
  'Ready for a quote': 'ພ້ອມຮັບໃບສະເໜີລາຄາ',
  'Demo complete': 'ສາທິດສຳເລັດ',
  'Demo declined': 'ສາທິດຖືກປະຕິເສດ',
  'Bind outcome unknown': 'ບໍ່ຮູ້ຜົນການຮັບປະກັນ',
  Rejected: 'ຖືກປະຕິເສດ',
  'Demo approved': 'ສາທິດອະນຸມັດ',
  'Correction requested': 'ຂໍໃຫ້ແກ້ໄຂ',
  'Payment simulated': 'ຈຳລອງການຊຳລະແລ້ວ',
  'Payment failed (demo)': 'ການຊຳລະລົ້ມເຫຼວ (ສາທິດ)',
  'Payment pending': 'ລໍຖ້າການຊຳລະ',
  'Not started': 'ຍັງບໍ່ເລີ່ມ',
  'Not submitted': 'ຍັງບໍ່ຍື່ນ',
  'Insurance issuance pending': 'ລໍຖ້າອອກປະກັນໄພ',
  'Insurance issuance blocked by TeleTour decision': 'ການອອກປະກັນໄພຖືກລະງັບໂດຍການຕັດສິນ TeleTour',
  'Pre-review (demo)': 'ກວດກາເບື້ອງຕົ້ນ (ສາທິດ)',
  'Insurer confirmed (demo)': 'ບໍລິສັດປະກັນໄພຢືນຢັນ (ສາທິດ)',
  'Insurer declined (demo)': 'ບໍລິສັດປະກັນໄພປະຕິເສດ (ສາທິດ)',
  'Insurer outcome unknown': 'ບໍ່ຮູ້ຜົນຈາກບໍລິສັດປະກັນໄພ',

  // Status board rows and next actions
  'Insurance application': 'ໃບສະໝັກປະກັນໄພ',
  Payment: 'ການຊຳລະເງິນ',
  Insurer: 'ບໍລິສັດປະກັນໄພ',
  'TeleTour review': 'ການກວດກາ TeleTour',
  'Wait for officer review.': 'ລໍຖ້າເຈົ້າໜ້າທີ່ກວດກາ.',
  'Correct the application and submit again.': 'ແກ້ໄຂໃບສະໝັກ ແລະ ຍື່ນໃໝ່.',
  'Correct the TeleTour plan and submit again.': 'ແກ້ໄຂແຜນ TeleTour ແລະ ຍື່ນໃໝ່.',
  'This version cannot continue.': 'ສະບັບນີ້ສືບຕໍ່ບໍ່ໄດ້.',
  'Accept a quote, then pay.': 'ຍອມຮັບໃບສະເໜີລາຄາ, ຈາກນັ້ນຊຳລະເງິນ.',
  'Nothing needed.': 'ບໍ່ຕ້ອງເຮັດຫຍັງ.',
  'Nothing needed. Demonstration only: no coverage.':
    'ບໍ່ຕ້ອງເຮັດຫຍັງ. ສາທິດເທົ່ານັ້ນ: ບໍ່ມີຄວາມຄຸ້ມຄອງ.',
  'No cover in this demonstration.': 'ບໍ່ມີຄວາມຄຸ້ມຄອງໃນການສາທິດນີ້.',
  'Wait for the insurer outcome.': 'ລໍຖ້າຜົນຈາກບໍລິສັດປະກັນໄພ.',
  'Submit the TeleTour plan.': 'ຍື່ນແຜນ TeleTour.',
  'Complete the payment.': 'ສຳເລັດການຊຳລະເງິນ.',
  'Try the payment again.': 'ລອງຊຳລະເງິນອີກຄັ້ງ.',
  'Wait for insurer pre-review.': 'ລໍຖ້າການກວດກາເບື້ອງຕົ້ນຂອງບໍລິສັດປະກັນໄພ.',
  'Open TeleTour for details.': 'ເປີດ TeleTour ເພື່ອເບິ່ງລາຍລະອຽດ.',
  'Nothing needed now.': 'ຕອນນີ້ບໍ່ຕ້ອງເຮັດຫຍັງ.',
  'Opens when the application is ready for a quote.': 'ເປີດເມື່ອໃບສະໝັກພ້ອມຮັບໃບສະເໜີລາຄາ.',
  'Waiting for the insurer step.': 'ລໍຖ້າຂັ້ນຕອນຂອງບໍລິສັດປະກັນໄພ.',
  'Starts after payment.': 'ເລີ່ມຫຼັງການຊຳລະເງິນ.',
  'eTravel case record': 'ບັນທຶກເອກະສານ eTravel',
  'Payment simulator (demonstration)': 'ຕົວຈຳລອງການຊຳລະເງິນ (ສາທິດ)',
  'Payment provider': 'ຜູ້ໃຫ້ບໍລິການຊຳລະເງິນ',
  'Insurer simulator (demonstration)': 'ຕົວຈຳລອງບໍລິສັດປະກັນໄພ (ສາທິດ)',
  'TeleTour officer review (demonstration)': 'ການກວດກາຂອງເຈົ້າໜ້າທີ່ TeleTour (ສາທິດ)',

  // Misc
  'Insurer queue': 'ລາຍການບໍລິສັດປະກັນໄພ',
  Applications: 'ໃບສະໝັກ',
  'Drafts to finish': 'ຮ່າງທີ່ຕ້ອງເຮັດໃຫ້ສຳເລັດ',
  'In review': 'ກຳລັງກວດກາ',
  'Destination not set': 'ຍັງບໍ່ໄດ້ກຳນົດຈຸດໝາຍປາຍທາງ',
  'travel day': 'ມື້ເດີນທາງ',
  'travel days': 'ມື້ເດີນທາງ',
  'inclusive travel day': 'ມື້ເດີນທາງ (ລວມ)',
  'inclusive travel days': 'ມື້ເດີນທາງ (ລວມ)',
  // Product terms (shared/products.ts). Keep the "label: value" form; only the words change.
  'Proposed travel cover with accident, medical and assistance benefits.':
    'ຄວາມຄຸ້ມຄອງການເດີນທາງທີ່ສະເໜີ ພ້ອມຜົນປະໂຫຍດດ້ານອຸບັດຕິເຫດ, ການແພດ ແລະ ການຊ່ວຍເຫຼືອ.',
  'Proposed higher accident and medical limits for trips of 4–60 days.':
    'ວົງເງິນອຸບັດຕິເຫດ ແລະ ການແພດທີ່ສູງຂຶ້ນ ສຳລັບການເດີນທາງ 4–60 ມື້.',
  'Proposed sum insured: LAK 485,110,000 for 1 day; LAK 503,310,000 for 2–60 days':
    'ຈຳນວນເງິນເອົາປະກັນໄພທີ່ສະເໜີ: LAK 485,110,000 ສຳລັບ 1 ມື້; LAK 503,310,000 ສຳລັບ 2–60 ມື້',
  'Accidental death or total permanent disability: proposed maximum LAK 250,000,000 for ages 16–75; LAK 125,000,000 outside that band':
    'ການເສຍຊີວິດ ຫຼື ພິການຖາວອນທັງໝົດຈາກອຸບັດຕິເຫດ: ສູງສຸດທີ່ສະເໜີ LAK 250,000,000 ສຳລັບອາຍຸ 16–75 ປີ; LAK 125,000,000 ສຳລັບອາຍຸນອກຊ່ວງນັ້ນ',
  'Accident medical expenses: proposed maximum LAK 55,000,000':
    'ຄ່າປິ່ນປົວຈາກອຸບັດຕິເຫດ: ສູງສຸດທີ່ສະເໜີ LAK 55,000,000',
  'Lost baggage during international round-trip travel: not included for 1 day; proposed maximum LAK 5,500,000 for 2–60 days':
    'ກະເປົາເສຍຫາຍໃນການເດີນທາງໄປ-ກັບຕ່າງປະເທດ: ບໍ່ລວມສຳລັບ 1 ມື້; ສູງສຸດທີ່ສະເໜີ LAK 5,500,000 ສຳລັບ 2–60 ມື້',
  'Hospital daily allowance: proposed LAK 110,000 per day, maximum 7 days':
    'ເງິນຊົດເຊີຍນອນໂຮງໝໍລາຍວັນ: ທີ່ສະເໜີ LAK 110,000 ຕໍ່ມື້, ສູງສຸດ 7 ມື້',
  'Repatriation of remains: proposed maximum LAK 55,000,000':
    'ການສົ່ງສົບກັບປະເທດ: ສູງສຸດທີ່ສະເໜີ LAK 55,000,000',
  'Personal liability: not included for 1 day; proposed LAK 10,000,000 for 2–60 days':
    'ຄວາມຮັບຜິດຊອບຕໍ່ບຸກຄົນພາຍນອກ: ບໍ່ລວມສຳລັບ 1 ມື້; ທີ່ສະເໜີ LAK 10,000,000 ສຳລັບ 2–60 ມື້',
  'Passport loss: not included for 1 day; proposed LAK 2,700,000 for 2–60 days':
    'ໜັງສືຜ່ານແດນເສຍ: ບໍ່ລວມສຳລັບ 1 ມື້; ທີ່ສະເໜີ LAK 2,700,000 ສຳລັບ 2–60 ມື້',
  'Proposed sum insured: LAK 598,310,000': 'ຈຳນວນເງິນເອົາປະກັນໄພທີ່ສະເໜີ: LAK 598,310,000',
  'Accidental death or total permanent disability: proposed maximum LAK 300,000,000 for ages 16–75; LAK 150,000,000 outside that band':
    'ການເສຍຊີວິດ ຫຼື ພິການຖາວອນທັງໝົດຈາກອຸບັດຕິເຫດ: ສູງສຸດທີ່ສະເໜີ LAK 300,000,000 ສຳລັບອາຍຸ 16–75 ປີ; LAK 150,000,000 ສຳລັບອາຍຸນອກຊ່ວງນັ້ນ',
  'Accident medical expenses: proposed maximum LAK 75,000,000':
    'ຄ່າປິ່ນປົວຈາກອຸບັດຕິເຫດ: ສູງສຸດທີ່ສະເໜີ LAK 75,000,000',
  'Lost baggage during international round-trip travel: proposed maximum LAK 5,500,000':
    'ກະເປົາເສຍຫາຍໃນການເດີນທາງໄປ-ກັບຕ່າງປະເທດ: ສູງສຸດທີ່ສະເໜີ LAK 5,500,000',
  'Personal liability: proposed maximum LAK 10,000,000':
    'ຄວາມຮັບຜິດຊອບຕໍ່ບຸກຄົນພາຍນອກ: ສູງສຸດທີ່ສະເໜີ LAK 10,000,000',
  'Passport loss: proposed maximum LAK 2,700,000': 'ໜັງສືຜ່ານແດນເສຍ: ສູງສຸດທີ່ສະເໜີ LAK 2,700,000',
  'Proposed limits only. Actual coverage, exclusions, age eligibility and policy wording require insurer approval.':
    'ວົງເງິນທີ່ສະເໜີເທົ່ານັ້ນ. ຄວາມຄຸ້ມຄອງຕົວຈິງ, ຂໍ້ຍົກເວັ້ນ, ເງື່ອນໄຂອາຍຸ ແລະ ຖ້ອຍຄຳໃນກົມມະທຳ ຕ້ອງໄດ້ຮັບການອະນຸມັດຈາກບໍລິສັດປະກັນໄພ.',
  'Placeholder insurer': 'ບໍລິສັດປະກັນໄພຕົວແທນ',
  VERSION: 'ສະບັບ',
  'not saved': 'ຍັງບໍ່ໄດ້ບັນທຶກ',
  Missing: 'ບໍ່ມີ',
  unverified: 'ຍັງບໍ່ໄດ້ຢັ້ງຢືນ',
  Unverified: 'ຍັງບໍ່ໄດ້ຢັ້ງຢືນ',
  'Refund requests are not available here yet. Payment return and insurance cancellation require separate verified decisions.':
    'ຍັງບໍ່ສາມາດຂໍຄືນເງິນຢູ່ນີ້ໄດ້. ການຄືນເງິນ ແລະ ການຍົກເລີກປະກັນໄພຕ້ອງມີການຕັດສິນທີ່ຢັ້ງຢືນແຍກກັນ.',
  'Claims cannot be submitted here yet. If you hold a real policy, follow the verified claims instructions from its insurer.':
    'ຍັງບໍ່ສາມາດຍື່ນການຮຽກຮ້ອງຄ່າສິນໄໝຢູ່ນີ້ໄດ້. ຖ້າທ່ານມີກົມມະທຳແທ້, ໃຫ້ປະຕິບັດຕາມຄຳແນະນຳທີ່ຢັ້ງຢືນແລ້ວຂອງບໍລິສັດປະກັນໄພ.',
  'This page is not connected to emergency services. For an immediate emergency, contact local emergency services directly.':
    'ໜ້ານີ້ບໍ່ໄດ້ເຊື່ອມຕໍ່ກັບໜ່ວຍບໍລິການສຸກເສີນ. ກໍລະນີສຸກເສີນທັນທີ, ໃຫ້ຕິດຕໍ່ໜ່ວຍບໍລິການສຸກເສີນໃນທ້ອງຖິ່ນໂດຍກົງ.',
  'No verified insurer hospital network is connected. Confirm a facility and its coverage directly with your insurer.':
    'ບໍ່ມີເຄືອຂ່າຍໂຮງໝໍຂອງບໍລິສັດປະກັນໄພທີ່ຢັ້ງຢືນແລ້ວເຊື່ອມຕໍ່. ກະລຸນາຢືນຢັນສະຖານທີ່ ແລະ ຄວາມຄຸ້ມຄອງກັບບໍລິສັດປະກັນໄພຂອງທ່ານໂດຍກົງ.',
  'Add at least one traveller.': 'ເພີ່ມຜູ້ເດີນທາງຢ່າງໜ້ອຍໜຶ່ງຄົນ.',
  // In-app notifications (ADR-022)
  Notifications: 'ການແຈ້ງເຕືອນ',
  'Notifications, {count} unread': 'ການແຈ້ງເຕືອນ, ຍັງບໍ່ໄດ້ອ່ານ {count}',
  '{count} unread': 'ຍັງບໍ່ໄດ້ອ່ານ {count}',
  'All caught up': 'ອ່ານໝົດແລ້ວ',
  'Mark all as read': 'ໝາຍວ່າອ່ານແລ້ວທັງໝົດ',
  'Mark as read': 'ໝາຍວ່າອ່ານແລ້ວ',
  Unread: 'ຍັງບໍ່ໄດ້ອ່ານ',
  'Open application': 'ເປີດໃບສະໝັກ',
  'Show older notifications': 'ສະແດງການແຈ້ງເຕືອນທີ່ເກົ່າກວ່າ',
  'No notifications yet.': 'ຍັງບໍ່ມີການແຈ້ງເຕືອນ.',
  'Notifications could not be loaded.': 'ບໍ່ສາມາດໂຫຼດການແຈ້ງເຕືອນໄດ້.',
  'That did not work. Try again.': 'ບໍ່ສຳເລັດ. ກະລຸນາລອງໃໝ່.',
  'Updates are for your information only. They do not approve a trip, take a payment or confirm insurance cover.':
    'ການແຈ້ງເຕືອນເປັນຂໍ້ມູນເທົ່ານັ້ນ. ບໍ່ໄດ້ອະນຸມັດການເດີນທາງ, ບໍ່ໄດ້ຮັບການຊຳລະເງິນ ແລະ ບໍ່ໄດ້ຢືນຢັນຄວາມຄຸ້ມຄອງປະກັນໄພ.',
  'Application submitted': 'ຍື່ນໃບສະໝັກແລ້ວ',
  'Demonstration quote ready': 'ໃບສະເໜີລາຄາສາທິດພ້ອມແລ້ວ',
  'Sent for demonstration insurer pre-review': 'ສົ່ງໃຫ້ບໍລິສັດປະກັນໄພກວດກາເບື້ອງຕົ້ນ (ສາທິດ)',
  Update: 'ອັບເດດ',
  // Traveller app shell (ADR-024). DRAFT Lao, pending native review like the rest of this file.
  Home: 'ໜ້າຫຼັກ',
  Trips: 'ການເດີນທາງ',
  Claims: 'ການຮຽກຮ້ອງ',
  Me: 'ຂ້ອຍ',
  'Traveller navigation': 'ເມນູນັກທ່ອງທ່ຽວ',
  'Demonstration · synthetic data · no real coverage or payments':
    'ສາທິດ · ຂໍ້ມູນຈຳລອງ · ບໍ່ມີການຄຸ້ມຄອງ ຫຼື ການຈ່າຍເງິນແທ້',
  'BEFORE YOUR TRIP': 'ກ່ອນການເດີນທາງ',
  'ON YOUR TRIP': 'ລະຫວ່າງການເດີນທາງ',
  'AFTER YOUR TRIP': 'ຫຼັງການເດີນທາງ',
  WELCOME: 'ຍິນດີຕ້ອນຮັບ',
  '{place} starts tomorrow': '{place} ເລີ່ມມື້ອື່ນ',
  '{place} in {days} days': '{place} ອີກ {days} ມື້',
  'Travel safely in {place}': 'ເດີນທາງຢ່າງປອດໄພໃນ {place}',
  'Welcome back from {place}': 'ຍິນດີຕ້ອນຮັບກັບຈາກ {place}',
  'Plan your next trip': 'ວາງແຜນການເດີນທາງຄັ້ງຕໍ່ໄປ',
  'Hello,': 'ສະບາຍດີ,',
  'Open trip': 'ເປີດການເດີນທາງ',
  'Insure a trip in a few steps. Your policy and help stay on this phone.':
    'ປະກັນການເດີນທາງໃນບໍ່ເທົ່າໃດຂັ້ນຕອນ. ກົມທຳ ແລະ ການຊ່ວຍເຫຼືອຢູ່ໃນໂທລະສັບນີ້.',
  'Insure a trip': 'ປະກັນການເດີນທາງ',
  'Quick actions': 'ທາງລັດ',
  'Emergency help': 'ຊ່ວຍເຫຼືອສຸກເສີນ',
  Hospitals: 'ໂຮງໝໍ',
  'My policies': 'ກົມທຳຂອງຂ້ອຍ',
  'For an emergency, call local emergency services first. This app is not a monitored emergency service.':
    'ກໍລະນີສຸກເສີນ, ໃຫ້ໂທຫາບໍລິການສຸກເສີນທ້ອງຖິ່ນກ່ອນ. ແອັບນີ້ບໍ່ແມ່ນບໍລິການສຸກເສີນທີ່ມີຄົນຕິດຕາມ.',
  'No trips yet. Insure a trip to see it here.':
    'ຍັງບໍ່ມີການເດີນທາງ. ປະກັນການເດີນທາງເພື່ອເບິ່ງຢູ່ນີ້.',
  // Traveller sign-in and passport scan (ADR-025). DRAFT Lao, pending native review.
  'Sign in with a one-time code': 'ເຂົ້າສູ່ລະບົບດ້ວຍລະຫັດຄັ້ງດຽວ',
  'Send the code by': 'ສົ່ງລະຫັດທາງ',
  'Phone (SMS)': 'ໂທລະສັບ (SMS)',
  'Email address': 'ທີ່ຢູ່ອີເມວ',
  'Phone number': 'ເບີໂທລະສັບ',
  'Start with + and the country code, for example +856.':
    'ເລີ່ມດ້ວຍ + ແລະ ລະຫັດປະເທດ, ຕົວຢ່າງ +856.',
  'Send code': 'ສົ່ງລະຫັດ',
  'If this can receive messages, a 6-digit code is on its way. It works for 10 minutes.':
    'ຖ້າທີ່ຢູ່ນີ້ຮັບຂໍ້ຄວາມໄດ້, ລະຫັດ 6 ຕົວເລກກຳລັງຖືກສົ່ງໄປ. ລະຫັດໃຊ້ໄດ້ 10 ນາທີ.',
  'Development code (synthetic, not sent)': 'ລະຫັດທົດລອງ (ຈຳລອງ, ບໍ່ໄດ້ສົ່ງແທ້)',
  '6-digit code': 'ລະຫັດ 6 ຕົວເລກ',
  'Send a new code': 'ສົ່ງລະຫັດໃໝ່',
  'Use a different email or phone': 'ໃຊ້ອີເມວ ຫຼື ເບີໂທອື່ນ',
  'New here? The same code creates your traveller account. Use it again to recover access.':
    'ມາໃໝ່ບໍ? ລະຫັດດຽວກັນນີ້ຈະສ້າງບັນຊີນັກທ່ອງທ່ຽວໃຫ້ທ່ານ. ໃຊ້ອີກຄັ້ງເພື່ອກູ້ຄືນການເຂົ້າເຖິງ.',
  'Enter a valid email address.': 'ກະລຸນາໃສ່ທີ່ຢູ່ອີເມວທີ່ຖືກຕ້ອງ.',
  'Enter the phone number with + and the country code.':
    'ກະລຸນາໃສ່ເບີໂທລະສັບພ້ອມ + ແລະ ລະຫັດປະເທດ.',
  'The code is wrong or has expired. Request a new code.':
    'ລະຫັດບໍ່ຖືກຕ້ອງ ຫຼື ໝົດອາຍຸແລ້ວ. ກະລຸນາຂໍລະຫັດໃໝ່.',
  'Too many codes were requested. Wait 15 minutes and try again.':
    'ຂໍລະຫັດຫຼາຍເກີນໄປ. ກະລຸນາລໍຖ້າ 15 ນາທີ ແລ້ວລອງໃໝ່.',
  'One-time-code sign-in is not available in this environment yet.':
    'ການເຂົ້າສູ່ລະບົບດ້ວຍລະຫັດຄັ້ງດຽວຍັງບໍ່ມີໃນລະບົບນີ້.',
  'Or use a demonstration account': 'ຫຼື ໃຊ້ບັນຊີສາທິດ',
  'Scan passport': 'ສະແກນໜັງສືຜ່ານແດນ',
  'The photo and the lines stay on this device. Nothing is uploaded or saved until you save the form.':
    'ຮູບ ແລະ ແຖວຂໍ້ຄວາມຢູ່ໃນອຸປະກອນນີ້ເທົ່ານັ້ນ. ບໍ່ມີຫຍັງຖືກອັບໂຫຼດ ຫຼື ບັນທຶກຈົນກວ່າທ່ານຈະບັນທຶກແບບຟອມ.',
  'Take a photo of the photo page': 'ຖ່າຍຮູບໜ້າທີ່ມີຮູບ',
  'Check the lines below, then read them.': 'ກວດແຖວຂ້າງລຸ່ມ, ແລ້ວກົດອ່ານ.',
  'Automatic passport reading is not set up yet. Type the two lines from the bottom of the photo page instead. The photo was not kept.':
    'ການອ່ານໜັງສືຜ່ານແດນອັດຕະໂນມັດຍັງບໍ່ໄດ້ຕັ້ງຄ່າ. ກະລຸນາພິມສອງແຖວລຸ່ມສຸດຂອງໜ້າທີ່ມີຮູບແທນ. ຮູບບໍ່ໄດ້ຖືກເກັບໄວ້.',
  'The photo could not be read. Type the two lines instead.':
    'ບໍ່ສາມາດອ່ານຮູບໄດ້. ກະລຸນາພິມສອງແຖວແທນ.',
  'Enter the two MRZ lines (the lines with < signs at the bottom of the photo page).':
    'ໃສ່ສອງແຖວ MRZ (ແຖວທີ່ມີເຄື່ອງໝາຍ < ຢູ່ລຸ່ມສຸດຂອງໜ້າທີ່ມີຮູບ).',
  'MRZ line 1': 'ແຖວ MRZ ທີ 1',
  'MRZ line 2': 'ແຖວ MRZ ທີ 2',
  'Read lines': 'ອ່ານແຖວ',
  'Details from the passport': 'ຂໍ້ມູນຈາກໜັງສືຜ່ານແດນ',
  'Check these details before you use them.': 'ກວດຂໍ້ມູນເຫຼົ່ານີ້ກ່ອນນຳໃຊ້.',
  'This passport has expired.': 'ໜັງສືຜ່ານແດນນີ້ໝົດອາຍຸແລ້ວ.',
  'The passport code {code} is not in the country list. Choose a country.':
    'ລະຫັດ {code} ໃນໜັງສືຜ່ານແດນບໍ່ມີໃນລາຍຊື່ປະເທດ. ກະລຸນາເລືອກປະເທດ.',
  'Use these details': 'ໃຊ້ຂໍ້ມູນເຫຼົ່ານີ້',
  'Each line must have 44 characters. Include every < sign.':
    'ແຕ່ລະແຖວຕ້ອງມີ 44 ຕົວອັກສອນ. ໃສ່ເຄື່ອງໝາຍ < ທຸກຕົວ.',
  'Use only the letters, numbers and < signs shown on the passport.':
    'ໃຊ້ສະເພາະຕົວອັກສອນ, ຕົວເລກ ແລະ ເຄື່ອງໝາຍ < ທີ່ສະແດງໃນໜັງສືຜ່ານແດນ.',
  'These lines are not from a passport photo page.':
    'ແຖວເຫຼົ່ານີ້ບໍ່ແມ່ນຈາກໜ້າທີ່ມີຮູບຂອງໜັງສືຜ່ານແດນ.',
  'The name in line 1 could not be read.': 'ບໍ່ສາມາດອ່ານຊື່ໃນແຖວທີ 1 ໄດ້.',
  'The document number does not match its check digit.': 'ເລກເອກະສານບໍ່ກົງກັບຕົວເລກກວດສອບ.',
  'The date of birth is not a valid date.': 'ວັນເດືອນປີເກີດບໍ່ຖືກຕ້ອງ.',
  'The date of birth does not match its check digit.': 'ວັນເດືອນປີເກີດບໍ່ກົງກັບຕົວເລກກວດສອບ.',
  'The expiry date is not a valid date.': 'ວັນໝົດອາຍຸບໍ່ຖືກຕ້ອງ.',
  'The expiry date does not match its check digit.': 'ວັນໝົດອາຍຸບໍ່ກົງກັບຕົວເລກກວດສອບ.',
  'The personal number does not match its check digit.': 'ເລກສ່ວນຕົວບໍ່ກົງກັບຕົວເລກກວດສອບ.',
  'Line 2 does not match its final check digit. Check each character.':
    'ແຖວທີ 2 ບໍ່ກົງກັບຕົວເລກກວດສອບສຸດທ້າຍ. ກະລຸນາກວດທຸກຕົວອັກສອນ.',
  // Phase 1 step 3: family and friends profiles, My people (ADR-026). DRAFT Lao.
  'My people': 'ຄົນຂອງຂ້ອຍ',
  'Your account': 'ບັນຊີຂອງທ່ານ',
  'Spouse or partner': 'ຄູ່ສົມລົດ ຫຼື ຄູ່ຊີວິດ',
  Child: 'ລູກ',
  Parent: 'ພໍ່ ຫຼື ແມ່',
  Sibling: 'ອ້າຍເອື້ອຍນ້ອງ',
  Friend: 'ໝູ່',
  Other: 'ອື່ນໆ',
  '1 year': '1 ປີ',
  '{n} years': '{n} ປີ',
  'Claiming records the request only. It does not give access to the policy yet: purchaser representation and delivery to insured people await owner approval (ADR-012).':
    'ການຮັບເອົາແມ່ນບັນທຶກຄຳຂໍເທົ່ານັ້ນ. ຍັງບໍ່ໃຫ້ສິດເຂົ້າເຖິງກົມທຳເທື່ອ: ການເປັນຕົວແທນຂອງຜູ້ຊື້ ແລະ ການສົ່ງໃຫ້ຜູ້ໄດ້ຮັບການປະກັນ ລໍຖ້າການອະນຸມັດຈາກເຈົ້າຂອງ (ADR-012).',
  '{name} was added.': 'ເພີ່ມ {name} ແລ້ວ.',
  '{name} was saved.': 'ບັນທຶກ {name} ແລ້ວ.',
  '{name} was deleted.': 'ລຶບ {name} ແລ້ວ.',
  'Add a person': 'ເພີ່ມຄົນ',
  'Edit person': 'ແກ້ໄຂຂໍ້ມູນຄົນ',
  'As it appears on the travel document.': 'ຕາມທີ່ຂຽນໃນເອກະສານເດີນທາງ.',
  'Relationship to you': 'ຄວາມສຳພັນກັບທ່ານ',
  'Stored encrypted. Use synthetic numbers in this demonstration.':
    'ເກັບແບບເຂົ້າລະຫັດ. ໃຫ້ໃຊ້ເລກຈຳລອງໃນການສາທິດນີ້.',
  'Ends in {hint}. Leave empty to keep it.': 'ລົງທ້າຍດ້ວຍ {hint}. ປະວ່າງໄວ້ເພື່ອໃຊ້ເລກເດີມ.',
  'Add person': 'ເພີ່ມຄົນ',
  'Save changes': 'ບັນທຶກການປ່ຽນແປງ',
  'People you often insure. You stay the purchaser; add them to a trip as insured travellers.':
    'ຄົນທີ່ທ່ານມັກຊື້ປະກັນໃຫ້. ທ່ານຍັງເປັນຜູ້ຊື້; ເພີ່ມເຂົາເຈົ້າເຂົ້າການເດີນທາງເປັນຜູ້ໄດ້ຮັບການປະກັນ.',
  'Your people could not load. Try again.': 'ໂຫຼດລາຍຊື່ຄົນບໍ່ໄດ້. ລອງໃໝ່.',
  'No people saved yet': 'ຍັງບໍ່ມີຄົນທີ່ບັນທຶກໄວ້',
  'Save yourself, family and friends once, then add them to any trip in one step.':
    'ບັນທຶກຕົນເອງ, ຄອບຄົວ ແລະ ໝູ່ ຄັ້ງດຽວ, ແລ້ວເພີ່ມເຂົ້າການເດີນທາງໃດກໍໄດ້ໃນຂັ້ນຕອນດຽວ.',
  'Add your first person': 'ເພີ່ມຄົນທຳອິດ',
  'Saved people': 'ຄົນທີ່ບັນທຶກໄວ້',
  'Document ending {hint}': 'ເອກະສານລົງທ້າຍ {hint}',
  'Claim recorded {date}': 'ບັນທຶກການຮັບເອົາແລ້ວ {date}',
  'Claim link open until {date}': 'ລິ້ງຮັບເອົາໃຊ້ໄດ້ຮອດ {date}',
  'Under 18: no claim link.': 'ອາຍຸຕ່ຳກວ່າ 18 ປີ: ບໍ່ມີລິ້ງຮັບເອົາ.',
  'Edit {name}': 'ແກ້ໄຂ {name}',
  'Share claim link with {name}': 'ແບ່ງປັນລິ້ງຮັບເອົາໃຫ້ {name}',
  'Claim link': 'ລິ້ງຮັບເອົາ',
  'Delete {name}': 'ລຶບ {name}',
  Delete: 'ລຶບ',
  'Delete {name}?': 'ລຶບ {name} ບໍ?',
  'This removes the saved details from My people. Trips that already include this person keep their own copy.':
    'ນີ້ຈະລຶບຂໍ້ມູນອອກຈາກ ຄົນຂອງຂ້ອຍ. ການເດີນທາງທີ່ມີຄົນນີ້ແລ້ວ ຍັງເກັບສຳເນົາຂອງຕົນເອງ.',
  'Claim link for {name}': 'ລິ້ງຮັບເອົາສຳລັບ {name}',
  'Send this link to {name} only. It works once, for a signed-in traveller, until {date}.':
    'ສົ່ງລິ້ງນີ້ໃຫ້ {name} ເທົ່ານັ້ນ. ໃຊ້ໄດ້ຄັ້ງດຽວ ສຳລັບນັກທ່ອງທ່ຽວທີ່ເຂົ້າສູ່ລະບົບ ຮອດ {date}.',
  'QR code for the claim link': 'ລະຫັດ QR ສຳລັບລິ້ງຮັບເອົາ',
  Copied: 'ສຳເນົາແລ້ວ',
  'Copy link': 'ສຳເນົາລິ້ງ',
  'Cancel link': 'ຍົກເລີກລິ້ງ',
  'Claim your policy view': 'ຮັບເອົາການເບິ່ງກົມທຳຂອງທ່ານ',
  'Your claim is recorded.': 'ບັນທຶກການຮັບເອົາຂອງທ່ານແລ້ວ.',
  'Someone who insured you on a trip shared this link so you can see your own policy in your account.':
    'ຜູ້ທີ່ຊື້ປະກັນການເດີນທາງໃຫ້ທ່ານ ໄດ້ແບ່ງປັນລິ້ງນີ້ ເພື່ອໃຫ້ທ່ານເບິ່ງກົມທຳຂອງຕົນເອງໃນບັນຊີຂອງທ່ານ.',
  'Record my claim': 'ບັນທຶກການຮັບເອົາຂອງຂ້ອຍ',
  'Add from my people': 'ເພີ່ມຈາກຄົນຂອງຂ້ອຍ',
  'Save people in My people': 'ບັນທຶກຄົນໃນ ຄົນຂອງຂ້ອຍ',
  'You stay the purchaser. Chosen people are copied into this trip as insured travellers.':
    'ທ່ານຍັງເປັນຜູ້ຊື້. ຄົນທີ່ເລືອກຈະຖືກສຳເນົາເຂົ້າການເດີນທາງນີ້ເປັນຜູ້ໄດ້ຮັບການປະກັນ.',
  'Add {n} to this trip': 'ເພີ່ມ {n} ຄົນເຂົ້າການເດີນທາງນີ້',
  'Choose people to add': 'ເລືອກຄົນທີ່ຈະເພີ່ມ',
  // Hospital finder (ADR-029, Phase 1 step 6). DRAFT Lao, pending native review.
  'Hospitals and clinics': 'ໂຮງໝໍ ແລະ ຄລີນິກ',
  'Find a hospital or clinic': 'ຊອກຫາໂຮງໝໍ ຫຼື ຄລີນິກ',
  'In an emergency, call local emergency services first. This list is not a monitored emergency service.':
    'ກໍລະນີສຸກເສີນ, ໃຫ້ໂທຫາບໍລິການສຸກເສີນທ້ອງຖິ່ນກ່ອນ. ລາຍຊື່ນີ້ບໍ່ແມ່ນບໍລິການສຸກເສີນທີ່ມີຄົນຕິດຕາມ.',
  'Choose a province': 'ເລືອກແຂວງ',
  'All provinces': 'ທຸກແຂວງ',
  'Finding your location…': 'ກຳລັງຊອກຫາທີ່ຕັ້ງຂອງທ່ານ…',
  'Sort by distance (near me)': 'ຮຽງຕາມໄລຍະທາງ (ໃກ້ຂ້ອຍ)',
  'Your phone asks before sharing your location. It is used once, on this phone only, to sort the list by distance. It is not sent to eTravel.':
    'ໂທລະສັບຂອງທ່ານຈະຖາມກ່ອນແບ່ງປັນທີ່ຕັ້ງ. ທີ່ຕັ້ງຖືກໃຊ້ຄັ້ງດຽວ, ໃນໂທລະສັບນີ້ເທົ່ານັ້ນ, ເພື່ອຮຽງລາຍຊື່ຕາມໄລຍະທາງ. ບໍ່ໄດ້ສົ່ງໄປຫາ eTravel.',
  'Location permission was not given.': 'ບໍ່ໄດ້ຮັບອະນຸຍາດໃຫ້ໃຊ້ທີ່ຕັ້ງ.',
  'Your location is not available on this device.': 'ບໍ່ສາມາດໃຊ້ທີ່ຕັ້ງຂອງທ່ານໃນອຸປະກອນນີ້ໄດ້.',
  'Choose a province to see facilities there.': 'ເລືອກແຂວງເພື່ອເບິ່ງສະຖານທີ່ໃນແຂວງນັ້ນ.',
  'Sorted by straight-line distance from you. Facilities without a map position are listed last.':
    'ຮຽງຕາມໄລຍະທາງເປັນເສັ້ນຊື່ຈາກທ່ານ. ສະຖານທີ່ທີ່ບໍ່ມີຕຳແໜ່ງແຜນທີ່ຈະຢູ່ທ້າຍສຸດ.',
  'Saved list from {date}. The list could not be refreshed, so details may have changed.':
    'ລາຍຊື່ທີ່ບັນທຶກໄວ້ເມື່ອ {date}. ບໍ່ສາມາດອັບເດດລາຍຊື່ໄດ້, ລາຍລະອຽດອາດມີການປ່ຽນແປງ.',
  'Map of facilities': 'ແຜນທີ່ສະຖານທີ່',
  'Map view is not available yet. Use the list below; it shows every facility.':
    'ຍັງບໍ່ມີແຜນທີ່ເທື່ອ. ໃຊ້ລາຍຊື່ຂ້າງລຸ່ມ; ມັນສະແດງທຸກສະຖານທີ່.',
  'The hospital list could not be loaded and no saved copy exists for this choice. Check your connection and try again.':
    'ບໍ່ສາມາດໂຫຼດລາຍຊື່ໂຮງໝໍໄດ້ ແລະ ບໍ່ມີສຳເນົາທີ່ບັນທຶກໄວ້ສຳລັບການເລືອກນີ້. ກວດເບິ່ງການເຊື່ອມຕໍ່ ແລ້ວລອງໃໝ່.',
  'No facilities are listed in {province} yet.': 'ຍັງບໍ່ມີສະຖານທີ່ໃນ {province}.',
  'No facilities are listed yet.': 'ຍັງບໍ່ມີສະຖານທີ່ໃນລາຍຊື່.',
  '{count} facilities': '{count} ສະຖານທີ່',
  Facilities: 'ສະຖານທີ່',
  Hospital: 'ໂຮງໝໍ',
  Clinic: 'ຄລີນິກ',
  '24-hour emergency': 'ສຸກເສີນ 24 ຊົ່ວໂມງ',
  'No 24-hour emergency listed': 'ບໍ່ມີຂໍ້ມູນສຸກເສີນ 24 ຊົ່ວໂມງ',
  'About {distance} away': 'ຫ່າງປະມານ {distance}',
  'Opening hours:': 'ເວລາເປີດ:',
  Call: 'ໂທ',
  'No phone number listed.': 'ບໍ່ມີເບີໂທລະສັບ.',
  'Verified {date}': 'ຢັ້ງຢືນເມື່ອ {date}',
  'Unverified listing': 'ຂໍ້ມູນຍັງບໍ່ໄດ້ຢັ້ງຢືນ',
  'Source:': 'ແຫຼ່ງຂໍ້ມູນ:',
  'Confirm cover with your insurer before treatment. Being listed here does not mean this facility is covered or in any insurer network.':
    'ກະລຸນາຢືນຢັນຄວາມຄຸ້ມຄອງກັບບໍລິສັດປະກັນໄພກ່ອນຮັບການປິ່ນປົວ. ການມີຊື່ຢູ່ນີ້ບໍ່ໄດ້ໝາຍຄວາມວ່າສະຖານທີ່ນີ້ໄດ້ຮັບຄວາມຄຸ້ມຄອງ ຫຼື ຢູ່ໃນເຄືອຂ່າຍຂອງບໍລິສັດປະກັນໄພໃດ.',
  // SOS v1 (Phase 1 step 7, ADR-030). DRAFT Lao, pending review by a Lao speaker.
  'This is not a monitored emergency service.': 'ນີ້ບໍ່ແມ່ນບໍລິການສຸກເສີນທີ່ມີຄົນຕິດຕາມ.',
  'Call emergency services first.': 'ໃຫ້ໂທຫາບໍລິການສຸກເສີນກ່ອນ.',
  'Emergency numbers in Laos': 'ເບີໂທສຸກເສີນໃນລາວ',
  'Pending Ministry confirmation': 'ລໍຖ້າກະຊວງຢືນຢັນ',
  'These numbers are commonly published. The Ministry of Public Security has not confirmed them for this app yet.':
    'ເບີເຫຼົ່ານີ້ແມ່ນເບີທີ່ເຜີຍແຜ່ທົ່ວໄປ. ກະຊວງປ້ອງກັນຄວາມສະຫງົບຍັງບໍ່ທັນຢືນຢັນສຳລັບແອັບນີ້.',
  'Call your tour operator': 'ໂທຫາບໍລິສັດນຳທ່ຽວຂອງທ່ານ',
  'You are on group trip {reference}. Call your tour operator or guide on the number they gave you.':
    'ທ່ານຢູ່ໃນການເດີນທາງເປັນກຸ່ມ {reference}. ໃຫ້ໂທຫາບໍລິສັດນຳທ່ຽວ ຫຼື ໄກດ໌ ຕາມເບີທີ່ເຂົາເຈົ້າໃຫ້ທ່ານ.',
  'Your agency is not notified automatically. Tell them yourself after you have called emergency services.':
    'ບໍລິສັດຂອງທ່ານບໍ່ໄດ້ຮັບແຈ້ງໂດຍອັດຕະໂນມັດ. ໃຫ້ແຈ້ງເຂົາເຈົ້າເອງຫຼັງຈາກໂທຫາບໍລິການສຸກເສີນແລ້ວ.',
  'Share my location by SMS': 'ແບ່ງປັນທີ່ຢູ່ຂອງຂ້ອຍທາງ SMS',
  'Your phone reads your location once and writes a text message. You choose who to send it to in your messages app. eTravel does not send or receive it.':
    'ໂທລະສັບຂອງທ່ານອ່ານທີ່ຢູ່ຄັ້ງດຽວ ແລະ ຂຽນຂໍ້ຄວາມ. ທ່ານເລືອກຜູ້ຮັບເອງໃນແອັບຂໍ້ຄວາມ. eTravel ບໍ່ໄດ້ສົ່ງ ຫຼື ຮັບຂໍ້ຄວາມນີ້.',
  'Hold to share': 'ກົດຄ້າງໄວ້ເພື່ອແບ່ງປັນ',
  'Press and hold for about 2 seconds.': 'ກົດຄ້າງໄວ້ປະມານ 2 ວິນາທີ.',
  'Keep holding for about 2 seconds, or use “Share without holding”.':
    'ກົດຄ້າງໄວ້ປະມານ 2 ວິນາທີ, ຫຼື ໃຊ້ “ແບ່ງປັນໂດຍບໍ່ຕ້ອງກົດຄ້າງ”.',
  'Share without holding': 'ແບ່ງປັນໂດຍບໍ່ຕ້ອງກົດຄ້າງ',
  'Read your location now and prepare a text message? Nothing is sent yet.':
    'ອ່ານທີ່ຢູ່ຂອງທ່ານດຽວນີ້ ແລະ ກຽມຂໍ້ຄວາມບໍ? ຍັງບໍ່ມີຫຍັງຖືກສົ່ງ.',
  'Get my location': 'ຫາທີ່ຢູ່ຂອງຂ້ອຍ',
  'Location found. Check the message, then open it.': 'ພົບທີ່ຢູ່ແລ້ວ. ກວດຂໍ້ຄວາມ, ແລ້ວເປີດມັນ.',
  'Location permission was denied.': 'ການອະນຸຍາດທີ່ຢູ່ຖືກປະຕິເສດ.',
  'Finding your location took too long.': 'ການຫາທີ່ຢູ່ຂອງທ່ານໃຊ້ເວລາດົນເກີນໄປ.',
  'Your location is not available right now.': 'ຕອນນີ້ບໍ່ສາມາດຫາທີ່ຢູ່ຂອງທ່ານໄດ້.',
  'This phone or browser cannot share a location.':
    'ໂທລະສັບ ຫຼື ບຣາວເຊີນີ້ບໍ່ສາມາດແບ່ງປັນທີ່ຢູ່ໄດ້.',
  'You can still send a message without your location.':
    'ທ່ານຍັງສາມາດສົ່ງຂໍ້ຄວາມໂດຍບໍ່ມີທີ່ຢູ່ໄດ້.',
  'Message preview': 'ຕົວຢ່າງຂໍ້ຄວາມ',
  'Open messages app': 'ເປີດແອັບຂໍ້ຄວາມ',
  'Try location again': 'ລອງຫາທີ່ຢູ່ອີກຄັ້ງ',
  'Start again': 'ເລີ່ມໃໝ່',
  'Medical ID': 'ຂໍ້ມູນທາງການແພດ',
  'Optional. Stored only in this browser on this phone and never sent to eTravel. Anyone who can open this app on this phone can read it. It is deleted when you sign out.':
    'ບໍ່ບັງຄັບ. ເກັບໄວ້ໃນບຣາວເຊີຂອງໂທລະສັບນີ້ເທົ່ານັ້ນ ແລະ ບໍ່ສົ່ງໄປຫາ eTravel. ຜູ້ທີ່ເປີດແອັບນີ້ໃນໂທລະສັບນີ້ໄດ້ສາມາດອ່ານມັນໄດ້. ມັນຈະຖືກລຶບເມື່ອທ່ານອອກຈາກລະບົບ.',
  'Blood type': 'ກຸ່ມເລືອດ',
  'Not known': 'ບໍ່ຮູ້',
  Allergies: 'ການແພ້',
  'Medical conditions': 'ພະຍາດປະຈຳຕົວ',
  Medications: 'ຢາທີ່ໃຊ້',
  'Emergency contact name': 'ຊື່ຜູ້ຕິດຕໍ່ສຸກເສີນ',
  'Emergency contact phone': 'ເບີໂທຜູ້ຕິດຕໍ່ສຸກເສີນ',
  'Save on this device': 'ບັນທຶກໃນອຸປະກອນນີ້',
  'Add medical ID': 'ເພີ່ມຂໍ້ມູນທາງການແພດ',
  'Edit medical ID': 'ແກ້ໄຂຂໍ້ມູນທາງການແພດ',
  'Delete medical ID': 'ລຶບຂໍ້ມູນທາງການແພດ',
  'Medical ID saved on this device only.': 'ບັນທຶກຂໍ້ມູນທາງການແພດໃນອຸປະກອນນີ້ເທົ່ານັ້ນ.',
  'Medical ID deleted from this device.': 'ລຶບຂໍ້ມູນທາງການແພດອອກຈາກອຸປະກອນນີ້ແລ້ວ.',
  'This browser would not save it. Private browsing can block storage.':
    'ບຣາວເຊີນີ້ບໍ່ຍອມບັນທຶກ. ການທ່ອງເວັບແບບສ່ວນຕົວອາດປິດກັ້ນການເກັບຂໍ້ມູນ.',
  // Phase 1 step 4: mobile ePolicy purchase, LaoQR payment states (ADR-027). DRAFT wording.
  'Gold suggested: your {days}-day trip is in the {band} day band.':
    'ແນະນຳ Gold: ການເດີນທາງ {days} ມື້ຂອງທ່ານຢູ່ໃນຊ່ວງ {band} ມື້.',
  'Platinum adds higher accident and medical limits.':
    'Platinum ເພີ່ມວົງເງິນອຸບັດຕິເຫດ ແລະ ການແພດທີ່ສູງກວ່າ.',
  'Platinum starts at {days} days.': 'Platinum ເລີ່ມແຕ່ {days} ມື້.',
  'Demonstration payment · no money moves': 'ການຈ່າຍເງິນສາທິດ · ບໍ່ມີເງິນເຄື່ອນຍ້າຍ',
  'How would you like to pay?': 'ທ່ານຕ້ອງການຈ່າຍແນວໃດ?',
  'Scan with your banking app. This demonstration QR cannot be paid.':
    'ສະແກນດ້ວຍແອັບທະນາຄານຂອງທ່ານ. QR ສາທິດນີ້ບໍ່ສາມາດຈ່າຍໄດ້.',
  'Show LaoQR code': 'ສະແດງລະຫັດ LaoQR',
  'Continue to card payment': 'ສືບຕໍ່ຈ່າຍດ້ວຍບັດ',
  Amount: 'ຈຳນວນເງິນ',
  'See policy status': 'ເບິ່ງສະຖານະກົມທຳ',
  'QR code expired · no money moved': 'ລະຫັດ QR ໝົດອາຍຸ · ບໍ່ມີເງິນເຄື່ອນຍ້າຍ',
  'Payment window expired · no money moved': 'ໝົດເວລາຈ່າຍເງິນ · ບໍ່ມີເງິນເຄື່ອນຍ້າຍ',
  'Payment failed · no money moved': 'ການຈ່າຍເງິນລົ້ມເຫຼວ · ບໍ່ມີເງິນເຄື່ອນຍ້າຍ',
  'This QR code can no longer be paid. Get a new code to try again.':
    'ລະຫັດ QR ນີ້ບໍ່ສາມາດຈ່າຍໄດ້ອີກ. ຂໍລະຫັດໃໝ່ເພື່ອລອງອີກຄັ້ງ.',
  'This card attempt can no longer be completed. Start a new attempt.':
    'ການຈ່າຍດ້ວຍບັດຄັ້ງນີ້ບໍ່ສາມາດສຳເລັດໄດ້ອີກ. ເລີ່ມຄັ້ງໃໝ່.',
  'The payment did not go through. You were not charged. You can try again; only one payment can ever succeed.':
    'ການຈ່າຍເງິນບໍ່ສຳເລັດ. ທ່ານບໍ່ໄດ້ຖືກຕັດເງິນ. ທ່ານສາມາດລອງອີກຄັ້ງ; ມີພຽງການຈ່າຍດຽວທີ່ສຳເລັດໄດ້.',
  'Get a new QR code': 'ຂໍລະຫັດ QR ໃໝ່',
  'Waiting for payment': 'ກຳລັງລໍຖ້າການຈ່າຍເງິນ',
  'Scan this code with your banking app. The page updates on its own.':
    'ສະແກນລະຫັດນີ້ດ້ວຍແອັບທະນາຄານຂອງທ່ານ. ໜ້ານີ້ຈະອັບເດດເອງ.',
  'Approve the payment with your card issuer. The page updates on its own.':
    'ອະນຸມັດການຈ່າຍເງິນກັບຜູ້ອອກບັດຂອງທ່ານ. ໜ້ານີ້ຈະອັບເດດເອງ.',
  'Demonstration LaoQR code. It cannot be paid.': 'ລະຫັດ LaoQR ສາທິດ. ບໍ່ສາມາດຈ່າຍໄດ້.',
  'Demonstration QR · not payable': 'QR ສາທິດ · ຈ່າຍບໍ່ໄດ້',
  'Expires in': 'ໝົດອາຍຸໃນ',
  'Checking…': 'ກຳລັງກວດສອບ…',
  Attempt: 'ຄັ້ງທີ',
  'Demonstration simulator': 'ເຄື່ອງຈຳລອງສາທິດ',
  'No bank is connected. Choose what the payer’s bank does.':
    'ບໍ່ມີທະນາຄານເຊື່ອມຕໍ່. ເລືອກສິ່ງທີ່ທະນາຄານຂອງຜູ້ຈ່າຍເຮັດ.',
  'Simulate: payer approves': 'ຈຳລອງ: ຜູ້ຈ່າຍອະນຸມັດ',
  'Simulate: payment fails': 'ຈຳລອງ: ການຈ່າຍລົ້ມເຫຼວ',
  'Simulate: QR code expires': 'ຈຳລອງ: ລະຫັດ QR ໝົດອາຍຸ',
  'Simulate: time runs out': 'ຈຳລອງ: ໝົດເວລາ',
  'Only one payment for this version can ever succeed.':
    'ມີພຽງການຈ່າຍເງິນດຽວສຳລັບສະບັບນີ້ທີ່ສຳເລັດໄດ້.',
  'Demonstration receipt · not a tax receipt': 'ໃບຮັບເງິນສາທິດ · ບໍ່ແມ່ນໃບຮັບເງິນອາກອນ',
  'Demonstration payment recorded. No money moved and no cover is issued by this receipt.':
    'ບັນທຶກການຈ່າຍເງິນສາທິດແລ້ວ. ບໍ່ມີເງິນເຄື່ອນຍ້າຍ ແລະ ໃບຮັບນີ້ບໍ່ອອກການຄຸ້ມຄອງ.',
  Method: 'ວິທີຈ່າຍ',
  Time: 'ເວລາ',
  'Your purchase, part by part': 'ການຊື້ຂອງທ່ານ, ແຕ່ລະສ່ວນ',
  'Payment, insurer and ePolicy each have their own status. One does not imply another.':
    'ການຈ່າຍເງິນ, ບໍລິສັດປະກັນໄພ ແລະ ePolicy ມີສະຖານະຂອງຕົນເອງ. ອັນໜຶ່ງບໍ່ໄດ້ໝາຍເຖິງອີກອັນໜຶ່ງ.',
  'Demonstration payment recorded. No money moved.':
    'ບັນທຶກການຈ່າຍເງິນສາທິດແລ້ວ. ບໍ່ມີເງິນເຄື່ອນຍ້າຍ.',
  'Nothing to do. Your demonstration receipt is in step 3.':
    'ບໍ່ຕ້ອງເຮັດຫຍັງ. ໃບຮັບເງິນສາທິດຢູ່ໃນຂັ້ນຕອນທີ 3.',
  'Payment failed. No money moved.': 'ການຈ່າຍເງິນລົ້ມເຫຼວ. ບໍ່ມີເງິນເຄື່ອນຍ້າຍ.',
  'Create a revision in step 2 to try again.': 'ສ້າງສະບັບແກ້ໄຂໃນຂັ້ນຕອນທີ 2 ເພື່ອລອງອີກຄັ້ງ.',
  'Not paid yet.': 'ຍັງບໍ່ໄດ້ຈ່າຍ.',
  'Pay in step 3.': 'ຈ່າຍໃນຂັ້ນຕອນທີ 3.',
  'The insurer simulator confirmed. This is not a real insurer decision.':
    'ເຄື່ອງຈຳລອງບໍລິສັດປະກັນໄພຢືນຢັນແລ້ວ. ນີ້ບໍ່ແມ່ນການຕັດສິນຂອງບໍລິສັດປະກັນໄພແທ້.',
  'Nothing to do. A real policy needs the selected insurer to confirm.':
    'ບໍ່ຕ້ອງເຮັດຫຍັງ. ກົມທຳແທ້ຕ້ອງໃຫ້ບໍລິສັດປະກັນໄພທີ່ເລືອກຢືນຢັນ.',
  'The insurer simulator declined.': 'ເຄື່ອງຈຳລອງບໍລິສັດປະກັນໄພປະຕິເສດ.',
  'No ePolicy can follow. A refund needs a separate decision.':
    'ບໍ່ສາມາດອອກ ePolicy ໄດ້. ການຄືນເງິນຕ້ອງມີການຕັດສິນແຍກຕ່າງຫາກ.',
  'The insurer has not answered.': 'ບໍລິສັດປະກັນໄພຍັງບໍ່ໄດ້ຕອບ.',
  'Wait for an answer. Do not rely on this trip being covered.':
    'ລໍຖ້າຄຳຕອບ. ຢ່າເພິ່ງພາວ່າການເດີນທາງນີ້ມີການຄຸ້ມຄອງ.',
  'Waiting for the selected insurer to answer.': 'ກຳລັງລໍຖ້າບໍລິສັດປະກັນໄພທີ່ເລືອກຕອບ.',
  'Nothing to do now. We show the answer here.':
    'ບໍ່ຕ້ອງເຮັດຫຍັງດຽວນີ້. ພວກເຮົາຈະສະແດງຄຳຕອບຢູ່ນີ້.',
  'Pay first.': 'ຈ່າຍກ່ອນ.',
  'A demonstration record exists. No ePolicy is issued and there is no cover.':
    'ມີບັນທຶກສາທິດ. ບໍ່ມີ ePolicy ອອກ ແລະ ບໍ່ມີການຄຸ້ມຄອງ.',
  'Real issuance needs a confirmed insurer bind and approved eTravel issuing authority.':
    'ການອອກແທ້ຕ້ອງມີການຢືນຢັນຈາກບໍລິສັດປະກັນໄພ ແລະ ອຳນາດອອກຂອງ eTravel ທີ່ອະນຸມັດແລ້ວ.',
  'No ePolicy is issued. There is no cover yet.': 'ບໍ່ມີ ePolicy ອອກ. ຍັງບໍ່ມີການຄຸ້ມຄອງ.',
  'No ePolicy will be issued for this version.': 'ຈະບໍ່ມີ ePolicy ອອກສຳລັບສະບັບນີ້.',
  'Comes only after payment and an insurer confirmation.':
    'ມີພຽງຫຼັງການຈ່າຍເງິນ ແລະ ການຢືນຢັນຈາກບໍລິສັດປະກັນໄພ.',
  'Awaiting insurer': 'ລໍຖ້າບໍລິສັດປະກັນໄພ',
  'Demonstration record only': 'ບັນທຶກສາທິດເທົ່ານັ້ນ',
  'Not issued': 'ຍັງບໍ່ອອກ',
  // Offline policy wallet (ADR-028, Phase 1 step 5). DRAFT Lao, pending native review.
  'Offline · saved {time}': 'ອອບລາຍ · ບັນທຶກເມື່ອ {time}',
  'Offline · nothing saved on this phone yet': 'ອອບລາຍ · ຍັງບໍ່ມີຂໍ້ມູນບັນທຶກໃນໂທລະສັບນີ້',
  'No policies yet. A trip appears here after its demonstration payment or insurer response.':
    'ຍັງບໍ່ມີກົມທຳ. ການເດີນທາງຈະສະແດງຢູ່ນີ້ຫຼັງຈາກການຈ່າຍເງິນສາທິດ ຫຼື ຄຳຕອບຂອງບໍລິສັດປະກັນໄພ.',
  'Demonstration · no coverage': 'ສາທິດ · ບໍ່ມີການຄຸ້ມຄອງ',
  'This is not an insurance policy. No insurer covers this trip.':
    'ນີ້ບໍ່ແມ່ນກົມທຳປະກັນໄພ. ບໍ່ມີບໍລິສັດປະກັນໄພໃດຄຸ້ມຄອງການເດີນທາງນີ້.',
  'Package not recorded': 'ບໍ່ໄດ້ບັນທຶກແພັກເກດ',
  '{count} travellers': 'ຜູ້ເດີນທາງ {count} ຄົນ',
  '1 traveller': 'ຜູ້ເດີນທາງ 1 ຄົນ',
  'Show QR for': 'ສະແດງ QR ຂອງ',
  'The traveller QR appears after the demonstration insurer response.':
    'QR ຂອງຜູ້ເດີນທາງຈະສະແດງຫຼັງຈາກຄຳຕອບສາທິດຂອງບໍລິສັດປະກັນໄພ.',
  'Insurer hotline: {number}': 'ສາຍດ່ວນບໍລິສັດປະກັນໄພ: {number}',
  'Insurer hotline: not yet provided': 'ສາຍດ່ວນບໍລິສັດປະກັນໄພ: ຍັງບໍ່ໄດ້ສະໜອງ',
  'Demonstration verification QR for {name}': 'QR ກວດສອບສາທິດຂອງ {name}',
  'Demonstration QR · not proof of insurance': 'QR ສາທິດ · ບໍ່ແມ່ນຫຼັກຖານການປະກັນໄພ',
  'Try again online': 'ລອງໃໝ່ແບບອອນລາຍ',
  'Remove from this phone': 'ລຶບອອກຈາກໂທລະສັບນີ້',
  'Open in My policies': 'ເປີດໃນກົມທຳຂອງຂ້ອຍ',
  'Not applicable': 'ບໍ່ກ່ຽວຂ້ອງ',
  // Help centre, contact form, designed states and public QR verify (Phase 1 step 8, ADR-031).
  // DRAFT Lao, pending native review like the rest of this file.
  Help: 'ຊ່ວຍເຫຼືອ',
  'Answers about the pilot app. Everything here is a demonstration: no real coverage, payment or approval.':
    'ຄຳຕອບກ່ຽວກັບແອັບທົດລອງ. ທຸກຢ່າງຢູ່ນີ້ແມ່ນການສາທິດ: ບໍ່ມີການຄຸ້ມຄອງ, ການຈ່າຍເງິນ ຫຼື ການອະນຸມັດແທ້.',
  'Search help': 'ຄົ້ນຫາການຊ່ວຍເຫຼືອ',
  '{count} answers found': 'ພົບ {count} ຄຳຕອບ',
  'No answers match your search': 'ບໍ່ມີຄຳຕອບທີ່ກົງກັບການຄົ້ນຫາ',
  'Try fewer or different words, or send the pilot team a message.':
    'ລອງໃຊ້ຄຳໜ້ອຍລົງ ຫຼື ຄຳອື່ນ, ຫຼື ສົ່ງຂໍ້ຄວາມຫາທີມທົດລອງ.',
  'Contact us': 'ຕິດຕໍ່ພວກເຮົາ',
  'Still need help?': 'ຍັງຕ້ອງການຄວາມຊ່ວຍເຫຼືອບໍ?',
  'There is no staffed support desk during the pilot; requests are reviewed by the pilot team.':
    'ບໍ່ມີໂຕະບໍລິການທີ່ມີພະນັກງານໃນໄລຍະທົດລອງ; ຄຳຂໍຖືກກວດເບິ່ງໂດຍທີມທົດລອງ.',
  'Help content version': 'ສະບັບເນື້ອໃນຊ່ວຍເຫຼືອ',
  'Lao wording is a draft.': 'ຖ້ອຍຄຳພາສາລາວແມ່ນສະບັບຮ່າງ.',
  'Back to help': 'ກັບໄປໜ້າຊ່ວຍເຫຼືອ',
  'Request received': 'ໄດ້ຮັບຄຳຂໍແລ້ວ',
  Request: 'ຄຳຂໍ',
  'Send another request': 'ສົ່ງຄຳຂໍອື່ນ',
  'Pilot support': 'ການຊ່ວຍເຫຼືອໄລຍະທົດລອງ',
  'This form is not for emergencies. In an emergency, contact local emergency services.':
    'ແບບຟອມນີ້ບໍ່ແມ່ນສຳລັບກໍລະນີສຸກເສີນ. ໃນກໍລະນີສຸກເສີນ, ໃຫ້ຕິດຕໍ່ບໍລິການສຸກເສີນທ້ອງຖິ່ນ.',
  'Your message was not sent. It is still in the form below.':
    'ຂໍ້ຄວາມຂອງທ່ານຍັງບໍ່ໄດ້ສົ່ງ. ມັນຍັງຢູ່ໃນແບບຟອມຂ້າງລຸ່ມ.',
  Topic: 'ຫົວຂໍ້',
  'Choose a topic': 'ເລືອກຫົວຂໍ້',
  Message: 'ຂໍ້ຄວາມ',
  'Do not include passport numbers, card numbers or medical details.':
    'ຢ່າໃສ່ເລກໜັງສືຜ່ານແດນ, ເລກບັດ ຫຼື ຂໍ້ມູນທາງການແພດ.',
  '{used} of {max} characters': '{used} ຈາກ {max} ຕົວອັກສອນ',
  'Case reference (optional)': 'ເລກອ້າງອີງກໍລະນີ (ບໍ່ບັງຄັບ)',
  'How should the pilot team reply?': 'ທີມທົດລອງຄວນຕອບກັບແນວໃດ?',
  'The pilot team uses the contact details saved in your profile under Me.':
    'ທີມທົດລອງໃຊ້ຂໍ້ມູນຕິດຕໍ່ທີ່ບັນທຶກໄວ້ໃນໂປຣໄຟລ໌ຂອງທ່ານໃນສ່ວນ "ຂ້ອຍ".',
  'No attachments. Text only.': 'ບໍ່ມີໄຟລ໌ແນບ. ຂໍ້ຄວາມເທົ່ານັ້ນ.',
  'Sending…': 'ກຳລັງສົ່ງ…',
  'Send request': 'ສົ່ງຄຳຂໍ',
  'Phone and chat': 'ໂທລະສັບ ແລະ ແຊັດ',
  'Phone and chat channels are not set up yet.': 'ຊ່ອງທາງໂທລະສັບ ແລະ ແຊັດຍັງບໍ່ໄດ້ຕັ້ງຄ່າ.',
  'Your requests': 'ຄຳຂໍຂອງທ່ານ',
  Received: 'ໄດ້ຮັບແລ້ວ',
  'No requests yet': 'ຍັງບໍ່ມີຄຳຂໍ',
  'Requests you send appear here.': 'ຄຳຂໍທີ່ທ່ານສົ່ງຈະສະແດງຢູ່ນີ້.',
  'Buying insurance': 'ການຊື້ປະກັນໄພ',
  'Wallet and offline use': 'ກະເປົາ ແລະ ການໃຊ້ແບບອອບລາຍ',
  'Family and claims': 'ຄອບຄົວ ແລະ ການຮຽກຮ້ອງ',
  'Privacy and passport data': 'ຄວາມເປັນສ່ວນຕົວ ແລະ ຂໍ້ມູນໜັງສືຜ່ານແດນ',
  'Something else': 'ເລື່ອງອື່ນ',
  Email: 'ອີເມວ',
  'Phone call': 'ໂທລະສັບ',
  Either: 'ອັນໃດກໍໄດ້',
  'You are offline': 'ທ່ານກຳລັງອອບລາຍ',
  'Check your connection, then try again.': 'ກວດເບິ່ງການເຊື່ອມຕໍ່ຂອງທ່ານ, ແລ້ວລອງໃໝ່.',
  'Your trips could not be loaded.': 'ບໍ່ສາມາດໂຫຼດການເດີນທາງຂອງທ່ານໄດ້.',
  'This page could not be loaded or saved.': 'ບໍ່ສາມາດໂຫຼດ ຫຼື ບັນທຶກໜ້ານີ້ໄດ້.',
  'Help and support': 'ຊ່ວຍເຫຼືອ ແລະ ສະໜັບສະໜູນ',
  'Answers about the pilot app and a way to contact the pilot team.':
    'ຄຳຕອບກ່ຽວກັບແອັບທົດລອງ ແລະ ວິທີຕິດຕໍ່ທີມທົດລອງ.',
  'No trips yet': 'ຍັງບໍ່ມີການເດີນທາງ',
  'Demonstration · not proof of coverage': 'ສາທິດ · ບໍ່ແມ່ນຫຼັກຖານການຄຸ້ມຄອງ',
  'This page shows synthetic demonstration data. It does not prove insurance coverage, payment or a government permit.':
    'ໜ້ານີ້ສະແດງຂໍ້ມູນສາທິດທີ່ຈຳລອງ. ມັນບໍ່ໄດ້ພິສູດການຄຸ້ມຄອງປະກັນໄພ, ການຈ່າຍເງິນ ຫຼື ໃບອະນຸຍາດຂອງລັດ.',
  'Traveller QR check': 'ກວດ QR ນັກທ່ອງທ່ຽວ',
  'This QR could not be checked.': 'ບໍ່ສາມາດກວດ QR ນີ້ໄດ້.',
  'Too many checks': 'ກວດຫຼາຍເກີນໄປ',
  'Wait a minute, then try again.': 'ລໍຖ້າໜຶ່ງນາທີ, ແລ້ວລອງໃໝ່.',
  'QR reference not found': 'ບໍ່ພົບເລກອ້າງອີງ QR',
  'This code could not be confirmed. It may be incomplete, replaced by a newer code, or public checks may not be available for this trip.':
    'ບໍ່ສາມາດຢືນຢັນລະຫັດນີ້ໄດ້. ມັນອາດບໍ່ຄົບຖ້ວນ, ຖືກແທນທີ່ດ້ວຍລະຫັດໃໝ່ກວ່າ, ຫຼື ການກວດສາທາລະນະອາດບໍ່ມີສຳລັບການເດີນທາງນີ້.',
  'Trip dates': 'ວັນທີເດີນທາງ',
  'Sign in': 'ເຂົ້າສູ່ລະບົບ',
  'Names are partly hidden. Document numbers and birth dates are never shown here.':
    'ຊື່ຖືກເຊື່ອງບາງສ່ວນ. ເລກເອກະສານ ແລະ ວັນເດືອນປີເກີດບໍ່ເຄີຍສະແດງຢູ່ນີ້.',
  'QR matches the current trip': 'QR ກົງກັບການເດີນທາງປັດຈຸບັນ',
  'This code belongs to the current version of this trip and the trip has not ended.':
    'ລະຫັດນີ້ເປັນຂອງສະບັບປັດຈຸບັນຂອງການເດີນທາງນີ້ ແລະ ການເດີນທາງຍັງບໍ່ສິ້ນສຸດ.',
  'Trip has ended': 'ການເດີນທາງສິ້ນສຸດແລ້ວ',
  'This code belongs to a trip whose last day has passed.':
    'ລະຫັດນີ້ເປັນຂອງການເດີນທາງທີ່ມື້ສຸດທ້າຍຜ່ານໄປແລ້ວ.',
  'Cannot confirm this QR': 'ບໍ່ສາມາດຢືນຢັນ QR ນີ້',
  'This code no longer matches the current trip, for example after the traveller list changed.':
    'ລະຫັດນີ້ບໍ່ກົງກັບການເດີນທາງປັດຈຸບັນອີກແລ້ວ, ເຊັ່ນ ຫຼັງຈາກລາຍຊື່ຜູ້ເດີນທາງປ່ຽນ.',
  // Phase 2 step 6: hospital/clinic portal v1 (ADR-038). DRAFT Lao, pending native review.
  'The camera could not be opened. Type or paste the QR reference.':
    'ບໍ່ສາມາດເປີດກ້ອງໄດ້. ພິມ ຫຼື ວາງເລກອ້າງອີງ QR.',
  'Camera view for the QR code': 'ພາບຈາກກ້ອງສຳລັບລະຫັດ QR',
  'Stop camera': 'ປິດກ້ອງ',
  'Demonstration · not coverage': 'ສາທິດ · ບໍ່ແມ່ນການຄຸ້ມຄອງ',
  'Request failed.': 'ຄຳຮ້ອງບໍ່ສຳເລັດ.',
  'Visit notice recorded': 'ບັນທຶກແຈ້ງການມາໂຮງໝໍແລ້ວ',
  'The traveller side and the insurer handling this trip, if any, see it in the app. It is not a guarantee of payment or a claim.':
    'ຝ່າຍນັກທ່ອງທ່ຽວ ແລະ ບໍລິສັດປະກັນໄພທີ່ຮັບຜິດຊອບການເດີນທາງນີ້ (ຖ້າມີ) ຈະເຫັນມັນໃນແອັບ. ມັນບໍ່ແມ່ນການຮັບປະກັນການຈ່າຍເງິນ ຫຼື ການຮຽກຮ້ອງຄ່າສິນໄໝ.',
  'Record a visit notice': 'ບັນທຶກແຈ້ງການມາໂຮງໝໍ',
  'Notices cannot be changed or deleted after they are recorded.':
    'ແຈ້ງການບໍ່ສາມາດແກ້ໄຂ ຫຼື ລຶບໄດ້ຫຼັງຈາກບັນທຶກແລ້ວ.',
  'Visit date': 'ວັນທີມາໂຮງໝໍ',
  'Short note (optional)': 'ໝາຍເຫດສັ້ນ (ບໍ່ບັງຄັບ)',
  'No names, document numbers, contact details or medical details.':
    'ບໍ່ໃສ່ຊື່, ເລກເອກະສານ, ຂໍ້ມູນຕິດຕໍ່ ຫຼື ລາຍລະອຽດທາງການແພດ.',
  'Remove names, document numbers, dates of birth and contact details from the note.':
    'ກະລຸນາລຶບຊື່, ເລກເອກະສານ, ວັນເດືອນປີເກີດ ແລະ ຂໍ້ມູນຕິດຕໍ່ອອກຈາກໝາຍເຫດ.',
  'Remove medical details from the note. Record only the visit and its reason category.':
    'ກະລຸນາລຶບລາຍລະອຽດທາງການແພດອອກຈາກໝາຍເຫດ. ບັນທຶກແຕ່ການມາ ແລະ ປະເພດເຫດຜົນເທົ່ານັ້ນ.',
  'Record notice': 'ບັນທຶກແຈ້ງການ',
  'Recent visit notices': 'ແຈ້ງການມາໂຮງໝໍລ່າສຸດ',
  'Synthetic data only. A status here is not insurance coverage, a payment or a guarantee of payment.':
    'ຂໍ້ມູນຈຳລອງເທົ່ານັ້ນ. ສະຖານະຢູ່ນີ້ບໍ່ແມ່ນການຄຸ້ມຄອງປະກັນໄພ, ການຈ່າຍເງິນ ຫຼື ການຮັບປະກັນການຈ່າຍເງິນ.',
  'Hospital portal': 'ປະຕູໂຮງໝໍ',
  'Check a traveller': 'ກວດນັກທ່ອງທ່ຽວ',
  'No facility is assigned to this account': 'ບັນຊີນີ້ຍັງບໍ່ໄດ້ຜູກກັບສະຖານພະຍາບານ',
  'Ask eTravel to link your account to your hospital or clinic.':
    'ຂໍໃຫ້ eTravel ເຊື່ອມບັນຊີຂອງທ່ານກັບໂຮງໝໍ ຫຼື ຄລີນິກຂອງທ່ານ.',
  Facility: 'ສະຖານພະຍາບານ',
  'Traveller QR reference': 'ເລກອ້າງອີງ QR ຂອງນັກທ່ອງທ່ຽວ',
  'Scan the QR on the traveller’s phone, or type or paste its link or code.':
    'ສະແກນ QR ຢູ່ໂທລະສັບຂອງນັກທ່ອງທ່ຽວ, ຫຼື ພິມ ຫຼື ວາງລິ້ງ ຫຼື ລະຫັດຂອງມັນ.',
  'Scan QR with camera': 'ສະແກນ QR ດ້ວຍກ້ອງ',
  'Purpose of this check': 'ຈຸດປະສົງຂອງການກວດນີ້',
  'Every check is recorded with its purpose.': 'ທຸກການກວດຖືກບັນທຶກພ້ອມຈຸດປະສົງ.',
  'Check status': 'ກວດສະຖານະ',
  Result: 'ຜົນ',
  'No traveller matches this reference. Check the code with the traveller. This check was recorded.':
    'ບໍ່ມີນັກທ່ອງທ່ຽວກົງກັບເລກອ້າງອີງນີ້. ກວດລະຫັດກັບນັກທ່ອງທ່ຽວ. ການກວດນີ້ຖືກບັນທຶກແລ້ວ.',
  'Insurer outcome': 'ຜົນຈາກບໍລິສັດປະກັນໄພ',
  'Three separate synthetic records. None of them is insurance coverage. Names are partly hidden; document numbers and medical data are never shown.':
    'ສາມບັນທຶກຈຳລອງແຍກກັນ. ບໍ່ມີອັນໃດເປັນການຄຸ້ມຄອງປະກັນໄພ. ຊື່ຖືກເຊື່ອງບາງສ່ວນ; ເລກເອກະສານ ແລະ ຂໍ້ມູນທາງການແພດບໍ່ເຄີຍສະແດງ.',
  'Guarantee of payment, claims and invoices come later. Nothing here promises payment.':
    'ການຮັບປະກັນການຈ່າຍເງິນ, ການຮຽກຮ້ອງ ແລະ ໃບແຈ້ງໜີ້ຈະມາພາຍຫຼັງ. ບໍ່ມີຫຍັງຢູ່ນີ້ສັນຍາວ່າຈະຈ່າຍເງິນ.',
  Admission: 'ນອນໂຮງໝໍ',
  'Outpatient visit': 'ກວດແບບຄົນເຈັບນອກ',
  'Emergency attendance': 'ມາຫ້ອງສຸກເສີນ',
  'Follow-up visit': 'ມາກວດຕິດຕາມ',
  'Transfer to another facility': 'ສົ່ງຕໍ່ໄປສະຖານພະຍາບານອື່ນ',
  'Cannot confirm': 'ບໍ່ສາມາດຢືນຢັນ',
  'Traveller found': 'ພົບນັກທ່ອງທ່ຽວ',
  'This QR matches the current version of a trip that has not ended.':
    'QR ນີ້ກົງກັບສະບັບປັດຈຸບັນຂອງການເດີນທາງທີ່ຍັງບໍ່ສິ້ນສຸດ.',
  'This QR belongs to a trip whose last day has passed.':
    'QR ນີ້ເປັນຂອງການເດີນທາງທີ່ມື້ສຸດທ້າຍຜ່ານໄປແລ້ວ.',
  'Hospital visit notice recorded (demonstration)': 'ບັນທຶກແຈ້ງການມາໂຮງໝໍແລ້ວ (ສາທິດ)',
};
