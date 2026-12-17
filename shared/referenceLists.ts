// Reference lists (data-input review L4, L7, L8; ADR-102): payout banks, nationalities listed
// first and claim decision reasons. Plain data and types, no zod, so screens load them without
// the Settings schemas (shared/settings.ts validates them). Lao is DRAFT, review PENDING.
import { COMMON_COUNTRIES } from './countries.js';

export type ReferenceListItem = { id: string; name: { en: string; lo: string | null } };
export type ReferenceLists = {
  payoutBanks: ReferenceListItem[];
  topNationalities: string[];
  declineReasons: ReferenceListItem[];
  partialReasons: ReferenceListItem[];
};
export type PublicReferenceLists = ReferenceLists & { version: number | null };

/** Until a version is approved: the banks most travellers use, today's countries, and reasons. */
export const defaultReferenceLists: ReferenceLists = {
  payoutBanks: [
    {
      id: 'bcel',
      name: {
        en: 'BCEL (Banque pour le Commerce Extérieur Lao)',
        lo: 'ທະນາຄານການຄ້າຕ່າງປະເທດລາວ (BCEL)',
      },
    },
    { id: 'ldb', name: { en: 'Lao Development Bank (LDB)', lo: 'ທະນາຄານພັດທະນາລາວ (LDB)' } },
    {
      id: 'apb',
      name: { en: 'Agricultural Promotion Bank (APB)', lo: 'ທະນາຄານສົ່ງເສີມກະສິກຳ (APB)' },
    },
    { id: 'jdb', name: { en: 'Joint Development Bank (JDB)', lo: 'ທະນາຄານຮ່ວມພັດທະນາ (JDB)' } },
    { id: 'lvb', name: { en: 'Lao-Viet Bank', lo: 'ທະນາຄານຮ່ວມທຸລະກິດລາວ-ຫວຽດ' } },
    { id: 'psv', name: { en: 'Phongsavanh Bank', lo: 'ທະນາຄານ ພົ້ງສະຫວັນ' } },
    { id: 'acleda', name: { en: 'ACLEDA Bank Lao', lo: 'ທະນາຄານ ACLEDA ລາວ' } },
    { id: 'indochina', name: { en: 'Indochina Bank', lo: 'ທະນາຄານ ອິນໂດຈີນ' } },
  ],
  topNationalities: [...COMMON_COUNTRIES],
  declineReasons: [
    {
      id: 'not-covered',
      name: {
        en: 'This loss is not covered by the policy.',
        lo: 'ຄວາມເສຍຫາຍນີ້ບໍ່ຢູ່ໃນການຄຸ້ມຄອງຂອງສັນຍາ.',
      },
    },
    {
      id: 'outside-period',
      name: {
        en: 'The incident happened outside the cover period.',
        lo: 'ເຫດການເກີດຂຶ້ນນອກໄລຍະການຄຸ້ມຄອງ.',
      },
    },
    {
      id: 'no-documents',
      name: {
        en: 'The documents needed to assess the claim were not provided.',
        lo: 'ບໍ່ໄດ້ສົ່ງເອກະສານທີ່ຈຳເປັນເພື່ອປະເມີນການຮຽກຮ້ອງ.',
      },
    },
    {
      id: 'exclusion',
      name: {
        en: 'A policy exclusion applies to this claim.',
        lo: 'ຂໍ້ຍົກເວັ້ນຂອງສັນຍານຳໃຊ້ກັບການຮຽກຮ້ອງນີ້.',
      },
    },
  ],
  partialReasons: [
    {
      id: 'over-limit',
      name: {
        en: 'Part of the amount is above the policy limit.',
        lo: 'ບາງສ່ວນຂອງຈຳນວນເງິນເກີນວົງເງິນຂອງສັນຍາ.',
      },
    },
    {
      id: 'not-all-covered',
      name: {
        en: 'Some of the costs are not covered by the policy.',
        lo: 'ບາງຄ່າໃຊ້ຈ່າຍບໍ່ຢູ່ໃນການຄຸ້ມຄອງຂອງສັນຍາ.',
      },
    },
    {
      id: 'receipts-missing',
      name: {
        en: 'Receipts were provided for part of the amount only.',
        lo: 'ມີໃບບິນສຳລັບບາງສ່ວນຂອງຈຳນວນເງິນເທົ່ານັ້ນ.',
      },
    },
  ],
};
