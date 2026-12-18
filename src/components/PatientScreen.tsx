import type {ComponentType} from 'react';
import {usePatientRoster} from '@/src/providers/PatientProvider';

/** Reset patient-specific drafts without tearing down navigation or the carousel. */
export function withPatientScope(Screen:ComponentType){
  function PatientScopedScreen(){
    const roster=usePatientRoster();
    return <Screen key={roster?.selectedId??'no-patient'}/>;
  }
  PatientScopedScreen.displayName=`PatientScoped(${Screen.displayName??Screen.name})`;
  return PatientScopedScreen;
}
