import { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { Card, Field, Screen, T } from '../components';
import { groupByTopic, helpContentVersion, pick, searchHelp } from '../faq';
import { useI18n } from '../i18n';
import { colors, space } from '../theme';

// Help centre (ADR-031): the web's questions and answers (src/traveller/helpContent.ts),
// bundled, so it works offline. Search matches English and Lao, as on the web.
export default function HelpCentreScreen() {
  const { t, lang } = useI18n();
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState<Set<string>>(() => new Set());
  const results = searchHelp(query);
  const toggle = (id: string) =>
    setOpen((now) => {
      const next = new Set(now);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  return (
    <Screen title={t('Help')}>
      <T style={styles.muted}>
        {t(
          'Answers about the pilot app. Everything here is a demonstration: no real coverage, payment or approval.',
        )}
      </T>
      <Field
        label={t('Search help')}
        value={query}
        onChangeText={setQuery}
        autoCorrect={false}
        autoCapitalize="none"
        returnKeyType="search"
      />
      <View accessibilityLiveRegion="polite">
        {query ? (
          <T style={styles.muted}>
            {t('{count} answers found').replace('{count}', String(results.length))}
          </T>
        ) : null}
      </View>
      {results.length === 0 ? (
        <Card>
          <T bold>{t('No answers match your search')}</T>
          <T style={styles.muted}>{t('Try fewer or different words.')}</T>
        </Card>
      ) : null}
      {groupByTopic(results, lang).map((group) => (
        <View key={group.topic} style={styles.group}>
          <T bold accessibilityRole="header" style={styles.topic}>
            {group.topic}
          </T>
          {group.entries.map((entry) => {
            const expanded = open.has(entry.id);
            return (
              <Card key={entry.id}>
                <Pressable
                  accessibilityRole="button"
                  accessibilityState={{ expanded }}
                  accessibilityLabel={pick(entry.question, lang)}
                  accessibilityHint={t(expanded ? 'Hides the answer' : 'Shows the answer')}
                  onPress={() => toggle(entry.id)}
                  style={styles.question}
                >
                  <T bold style={{ flex: 1 }}>
                    {pick(entry.question, lang)}
                  </T>
                  <T style={styles.chevron} importantForAccessibility="no">
                    {expanded ? '−' : '+'}
                  </T>
                </Pressable>
                {expanded
                  ? pick(entry.answer, lang).map((paragraph) => <T key={paragraph}>{paragraph}</T>)
                  : null}
              </Card>
            );
          })}
        </View>
      ))}
      <T style={styles.muted}>
        {t('Help content version')} {helpContentVersion} · {t('Lao wording is a draft.')}
      </T>
    </Screen>
  );
}

const styles = StyleSheet.create({
  muted: { color: colors.muted, fontSize: 14, lineHeight: 20 },
  group: { gap: space.sm },
  topic: { color: colors.deepTeal },
  question: { flexDirection: 'row', alignItems: 'center', minHeight: 44, gap: space.sm },
  chevron: { color: colors.primary, fontSize: 22 },
});
