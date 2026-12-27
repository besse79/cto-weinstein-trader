import PrivateScan from './PrivateScan'
import './style.css';
export const metadata={title:'CTO Weinstein Trader',description:'Simulation fictive, sans ordres réels'};
export default function Layout({children}:{children:React.ReactNode}){return <html lang="fr"><body><PrivateScan/>{children}</body></html>}
