import { useEffect, useState } from 'react';
import { Linking, Pressable, StyleSheet, View } from 'react-native';
import { Card, Loading, Notice, Screen, T } from '../components';
import { formatDateTime } from '../dates';
import {
  hospitalHours,
  hospitalName,
  hospitalPlace,
  loadHospitals,
  savedHospitals,
  sortHospitals,
  type HospitalLoad,
} from '../hospitals';
import { useI18n } from '../i18n';
import { colors } from '../theme';

// Hospitals and clinics (M2), reached from Help & SOS. The saved copy shows first (instant
// and offline), then the current directory replaces it. Calling uses the phone's dialler.
// Reference data only: a listing never means a hospital is covered (ADR-011).
export default function HospitalsScreen() {
  const { t, lang } = useI18n();
  const [load, setLoad] = useState<HospitalLoad | undefined>(undefined);
  useEffect(() => {
    let active = true;
    void savedHospitals().then(
      (list) => active && list && setLoad((now) => now ?? { list, source: 'saved' }),
    );
    void loadHospitals().then((loaded) => active && setLoad(loaded));
    return () => {
      active = false;
    };
  }, []);
  const items = load?.list ? sortHospitals(load.list.items, lang) : [];
  return (
    <Screen title={t('Hospitals and clinics')}>
      <T style={styles.muted}>
        {t(
          'No verified insurer hospital network is connected. Confirm a facility and its coverage directly with your insurer.',
        )}
      </T>
      {load?.source === 'saved' && load.list ? (
        <Notice title={t('Saved copy on this phone')}>
          {t('Last updated {time}').replace('{time}', formatDateTime(load.list.savedAt, lang))}
        </Notice>
      ) : null}
      {load === undefined ? <Loading label={t('Loading…')} /> : null}
      {load?.source === 'none' ? (
        <Notice tone="error">
          {t(
            'The hospital list could not be loaded and no saved copy exists for this choice. Check your connection and try again.',
          )}
        </Notice>
      ) : null}
      {load?.list && items.length === 0 ? (
        <Card>
          <T>{t('No hospitals or clinics here yet.')}</T>
        </Card>
      ) : null}
      {items.map((h) => {
        const hours = hospitalHours(h, lang);
        return (
          <Card key={h.id}>
            <T bold>{hospitalName(h, lang)}</T>
            <T style={styles.muted}>
              {t(h.kind === 'hospital' ? 'Hospital' : 'Clinic')} · {hospitalPlace(h, lang)}
            </T>
            {h.emergency24h ? <T style={styles.emergency}>{t('24-hour emergency')}</T> : null}
            {hours ? <T>{hours}</T> : null}
            {h.address ? <T style={styles.muted}>{h.address}</T> : null}
            {h.phone ? (
              <View>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`${t('Call')} ${hospitalName(h, lang)} ${h.phone}`}
                  onPress={() => void Linking.openURL(`tel:${h.phone!.replace(/[^0-9+]/g, '')}`)}
                  style={styles.call}
                >
                  <T bold style={styles.phone}>
                    {t('Call')} {h.phone}
                  </T>
                </Pressable>
              </View>
            ) : null}
          </Card>
        );
      })}
    </Screen>
  );
}

const styles = StyleSheet.create({
  muted: { color: colors.muted },
  emergency: { color: colors.danger, fontSize: 13 },
  call: { minHeight: 44, justifyContent: 'center' },
  phone: { color: colors.primary },
});
