import { AppProvider } from "@shopify/polaris";
import { BrowserRouter, NavLink, Route, Routes } from "react-router-dom";
import "@shopify/polaris/build/esm/styles.css";
import AuctionDashboardPage from "./pages/AuctionDashboardPage";
import CreateAuctionPage from "./pages/CreateAuctionPage";
import AddLotPage from "./pages/AddLotPage";
import LotDetailPage from "./pages/LotDetailPage";
import PublicAuctionListingPage from "./pages/storefront/PublicAuctionListingPage";
import PublicLotPage from "./pages/storefront/PublicLotPage";

export default function App() {
  return (
    <AppProvider i18n={{}}>
      <BrowserRouter>
        <nav style={{ display: "flex", gap: 12, padding: 12 }}>
          <NavLink to="/">Dashboard</NavLink>
          <NavLink to="/auctions/new">Create auction</NavLink>
          <NavLink to="/storefront/auctions">Storefront auctions</NavLink>
        </nav>
        <Routes>
          <Route path="/" element={<AuctionDashboardPage />} />
          <Route path="/auctions/new" element={<CreateAuctionPage />} />
          <Route path="/auctions/:auctionId/lots/new" element={<AddLotPage />} />
          <Route path="/admin/lots/:lotId" element={<LotDetailPage />} />
          <Route path="/storefront/auctions" element={<PublicAuctionListingPage />} />
          <Route path="/lots/:lotSlug" element={<PublicLotPage />} />
        </Routes>
      </BrowserRouter>
    </AppProvider>
  );
}
