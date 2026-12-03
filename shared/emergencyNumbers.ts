// Lao emergency numbers shown by SOS v1 (ADR-030) and the offline wallet (ADR-028).
// They are the commonly published numbers. None is confirmed by the Ministry of Public
// Security (MoPS) yet, so every screen must show "Pending Ministry confirmation" next to an
// unconfirmed number. Change `status` only with MoPS evidence named in `source`.
export type EmergencyNumber = {
  id: 'police' | 'fire' | 'ambulance' | 'tourist_police';
  number: string;
  label: { en: string; lo: string };
  status: 'unconfirmed' | 'confirmed';
  source: string;
};

const pending = 'Commonly published; pending MoPS confirmation';

export const emergencyNumbers: EmergencyNumber[] = [
  {
    id: 'police',
    number: '1191',
    label: { en: 'Police', lo: 'ຕຳຫຼວດ' },
    status: 'unconfirmed',
    source: pending,
  },
  {
    id: 'fire',
    number: '1190',
    label: { en: 'Fire', lo: 'ດັບເພີງ' },
    status: 'unconfirmed',
    source: pending,
  },
  {
    id: 'ambulance',
    number: '1195',
    label: { en: 'Ambulance', lo: 'ລົດໂຮງໝໍ' },
    status: 'unconfirmed',
    source: pending,
  },
];
