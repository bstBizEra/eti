import { Card, Screen, T } from '../../components';
import { useI18n } from '../../i18n';
import { colors } from '../../theme';

export default function TripsScreen() {
  const { t } = useI18n();
  return (
    <Screen title={t('My trips')}>
      <Card>
        <T style={{ color: colors.muted }}>{t('Your trips will appear here after sign-in.')}</T>
      </Card>
    </Screen>
  );
}
