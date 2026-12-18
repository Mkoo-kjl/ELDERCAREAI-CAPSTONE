import {withPatientScope} from '@/src/components/PatientScreen';
import { Redirect, useLocalSearchParams, useRouter } from 'expo-router';
import { useCallback, useState } from 'react';
import { Alert, Pressable, useColorScheme } from 'react-native';
import { AppText as Text } from '@/src/components/AppText';
import { GalaxyWatchConnection } from '@/src/components/GalaxyWatchConnection';
import { SetupScaffold } from '@/src/components/SetupScaffold';
import { supabase } from '@/src/lib/supabase';
import { useAuth } from '@/src/providers/AuthProvider';
import { getTheme } from '@/src/theme/colors';
import {usePatientRoster} from '@/src/providers/PatientProvider';
import {useHealthData} from '@/src/providers/HealthDataProvider';

export default withPatientScope(FitnessSetupScreen);
function FitnessSetupScreen() {
  const router = useRouter();
  const { mode,onboarding } = useLocalSearchParams<{ mode?: string;onboarding?:string }>();
  const roster=usePatientRoster();const {elderly}=useHealthData();
  const { session, refreshOnboarding } = useAuth();
  const theme = getTheme(useColorScheme() === 'dark');
  const [saving, setSaving] = useState(false);
  const done = useCallback(() => {void roster?.refreshPatients();router.replace(onboarding?'/patients?onboarding=1':mode==='add'?'/patients':mode === 'edit' ? '/profile' : '/setup/location');}, [mode,onboarding,roster?.refreshPatients, router]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!session) return <Redirect href="/login" />;
  const skip = async () => {
    if(mode==='add'){router.replace('/patients');return;}
    setSaving(true);
    try {
      const now = new Date().toISOString();
      const { error } = await supabase.from('onboarding_progress').upsert({ user_id: session.user.id,
        wearable_provider: 'galaxy_watch', wearable_status: roster?.watches.length?'connected':'skipped',paired_device_count:roster?.watches.length??0, wearable_completed_at: now, updated_at: now }, { onConflict: 'user_id' });
      if (error) throw error;
      await refreshOnboarding(); done();
    } catch (error) { Alert.alert('Unable to continue', error instanceof Error ? error.message : 'Please try again.'); }
    finally { setSaving(false); }
  };
  return <SetupScaffold step={3} title="Connect Galaxy Watch" subtitle={`Pair a Galaxy Watch4 or later to ${elderly?.full_name??'this patient'}. A new patient’s watch does not replace another patient’s device.`}>
    <GalaxyWatchConnection onConnected={done} />
    <Pressable disabled={saving} onPress={() => mode === 'edit' ? router.back() : void skip()} style={{ padding: 16, alignItems: 'center' }}>
      <Text style={{ color: theme.subtitle }}>{mode === 'edit' ? 'Back to profile' : 'Set up later'}</Text>
    </Pressable>
  </SetupScaffold>;
}
