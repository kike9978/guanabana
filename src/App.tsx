import { lazy, Suspense, useState } from 'react'
import {
  addLabel,
  prefillFrom,
  SUB_SCREEN_LABEL,
  tabLabel,
  type AddPrefill,
  type AddType,
  type EditableTransaction,
  type Route,
  type SubScreen,
} from './app/navigation'
import { useRouter } from './app/router'
import { AddSheet } from './components/AddSheet'
import { CommandBar } from './components/CommandBar'
import { ErrorNotice, StageErrorBoundary, UpdateNotice } from './components/ErrorNotice'
import { LockGate } from './components/LockGate'
import { MenuSheet } from './components/MenuSheet'
import { SavedToast } from './components/SavedToast'
import { StatusStrip, type Crumb } from './components/StatusStrip'
import { useLocalDb } from './db/useLocalDb'
import { MoneyDataProvider } from './db/useMoneyData'
import { Inicio } from './screens/Inicio'
import './App.css'

// Inicio ships with the app; every other screen loads on first visit. Offline, the service worker has them all.
const AddScreen = lazy(() => import('./screens/AddScreen').then((m) => ({ default: m.AddScreen })))
const Ahorro = lazy(() => import('./screens/Ahorro').then((m) => ({ default: m.Ahorro })))
const Ajustes = lazy(() => import('./screens/Ajustes').then((m) => ({ default: m.Ajustes })))
const Compromisos = lazy(() => import('./screens/Compromisos').then((m) => ({ default: m.Compromisos })))
const Cuentas = lazy(() => import('./screens/Cuentas').then((m) => ({ default: m.Cuentas })))
const Movimientos = lazy(() => import('./screens/Movimientos').then((m) => ({ default: m.Movimientos })))
const Prestamos = lazy(() => import('./screens/Prestamos').then((m) => ({ default: m.Prestamos })))
const Proyeccion = lazy(() => import('./screens/Proyeccion').then((m) => ({ default: m.Proyeccion })))
const Tiempo = lazy(() => import('./screens/Tiempo').then((m) => ({ default: m.Tiempo })))
const Viajes = lazy(() => import('./screens/Viajes').then((m) => ({ default: m.Viajes })))

/** The breadcrumb: each ancestor is tappable, the current screen is not. */
function routeCrumbs(route: Route, go: (route: Route) => void): Crumb[] {
  const tab = route.kind === 'tab' ? route.tab : route.from
  const tabCrumb: Crumb = { label: tabLabel(tab), onSelect: route.kind === 'tab' ? undefined : () => go({ kind: 'tab', tab }) }
  if (route.kind === 'tab') return [tabCrumb]
  if (route.kind === 'screen') return [tabCrumb, { label: SUB_SCREEN_LABEL[route.screen] }]
  return [
    tabCrumb,
    ...(route.screen ? [{ label: SUB_SCREEN_LABEL[route.screen], onSelect: () => go({ kind: 'screen', screen: route.screen!, from: tab }) }] : []),
    { label: `${route.editing ? 'Editar' : 'Agregar'} · ${addLabel(route.type)}` },
  ]
}

function routePath(route: Route): string[] {
  switch (route.kind) {
    case 'tab':
      return [tabLabel(route.tab)]
    case 'add':
      return [
        tabLabel(route.from),
        ...(route.screen ? [SUB_SCREEN_LABEL[route.screen]] : []),
        route.editing ? 'Editar' : 'Agregar',
        addLabel(route.type),
      ]
    case 'screen':
      return [tabLabel(route.from), SUB_SCREEN_LABEL[route.screen]]
  }
}

function App() {
  const db = useLocalDb()
  const { route, navigate, back: backTo } = useRouter()
  const [addOpen, setAddOpen] = useState(false)
  const [menuOpen, setMenuOpen] = useState(false)

  const currentTab = route.kind === 'tab' ? route.tab : route.from
  const currentScreen = route.kind === 'screen' ? route.screen : undefined
  const back = () =>
    backTo(route.kind === 'add' && route.screen ? { kind: 'screen', screen: route.screen, from: currentTab } : { kind: 'tab', tab: currentTab })
  const openAdd = (type: AddType, prefill?: AddPrefill) => {
    setAddOpen(false)
    navigate({ kind: 'add', type, from: currentTab, prefill, screen: currentScreen })
  }
  const openScreen = (screen: SubScreen) => {
    setMenuOpen(false)
    navigate({ kind: 'screen', screen, from: currentTab })
  }
  const openAccounts = () => openScreen('accounts')
  const openEdit = (tx: EditableTransaction) =>
    navigate({ kind: 'add', type: tx.type, from: currentTab, prefill: prefillFrom(tx), editing: tx })

  function renderStage() {
    if (route.kind === 'add') {
      return (
        <AddScreen
          key={JSON.stringify(route)}
          type={route.type}
          prefill={route.prefill}
          editing={route.editing}
          onDone={back}
          onNext={(type, prefill) => navigate({ ...route, type, prefill, editing: undefined }, { replace: true })}
          onOpenAccounts={openAccounts}
          onPlanWish={(wish) => navigate({ kind: 'tab', tab: 'proyeccion', wish })}
        />
      )
    }
    if (route.kind === 'screen') {
      if (route.screen === 'accounts') return <Cuentas />
      if (route.screen === 'commitments') return <Compromisos />
      if (route.screen === 'settings') return <Ajustes />
      if (route.screen === 'travel') return <Viajes />
      return <Prestamos onAdd={openAdd} />
    }
    switch (route.tab) {
      case 'inicio':
        return <Inicio onAdd={openAdd} onOpenScreen={openScreen} onOpenAhorro={() => navigate({ kind: 'tab', tab: 'ahorro' })} />
      case 'tiempo':
        return <Tiempo onAdd={openAdd} onOpenScreen={openScreen} />
      case 'movimientos':
        return <Movimientos onEdit={openEdit} />
      case 'ahorro':
        return <Ahorro onOpenScreen={openScreen} onAdd={openAdd} />
      case 'proyeccion':
        return <Proyeccion key={route.wish ? 'wish' : 'plan'} wish={route.wish} />
    }
  }

  return (
    <LockGate>
      <MoneyDataProvider>
        <div className="shell">
          <StatusStrip
            path={routeCrumbs(route, (next) => navigate(next))}
            db={db}
            onBack={route.kind === 'tab' ? undefined : back}
            onMenu={() => setMenuOpen(true)}
          />
          <UpdateNotice />
          <ErrorNotice />
          <main className="stage">
            <StageErrorBoundary resetKey={routePath(route).join('/')}>
              <Suspense fallback={null}>{renderStage()}</Suspense>
            </StageErrorBoundary>
          </main>
          <CommandBar
            active={currentTab}
            onTab={route.kind === 'tab'}
            onSelect={(tab) => navigate({ kind: 'tab', tab })}
            onAdd={() => setAddOpen(true)}
          />
          <AddSheet open={addOpen} onClose={() => setAddOpen(false)} onPick={(type) => openAdd(type)} />
          <SavedToast />
          <MenuSheet open={menuOpen} onClose={() => setMenuOpen(false)} onPick={openScreen} />
        </div>
      </MoneyDataProvider>
    </LockGate>
  )
}

export default App
