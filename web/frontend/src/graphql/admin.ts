export const ADMIN_PRODUCTS_QUERY = `#graphql
  query AdminProductsForLots($first: Int!, $query: String) {
    products(first: $first, query: $query, sortKey: UPDATED_AT, reverse: true) {
      edges {
        node {
          id
          title
          featuredImage {
            url
            altText
          }
          variants(first: 25) {
            edges {
              node {
                id
                title
                price
                sku
              }
            }
          }
        }
      }
    }
  }
`;

export const ADMIN_AUCTIONS_QUERY = `#graphql
  query AdminAuctionsDashboard($status: AuctionStatusFilter, $take: Int!, $skip: Int!) {
    auctions(status: $status, take: $take, skip: $skip) {
      id
      title
      status
      startsAt
      endsAt
      lotCount
      liveLotCount
      settledLotCount
    }
  }
`;

export const ADMIN_AUCTION_DETAIL_QUERY = `#graphql
  query AdminAuctionDetail($auctionId: ID!) {
    auction(id: $auctionId) {
      id
      title
      status
      startsAt
      endsAt
      lots {
        id
        lotNumber
        title
        status
        currentHighestBidAmount
        reserveMet
        bidCount
      }
    }
  }
`;

export const ADMIN_LOT_DETAIL_QUERY = `#graphql
  query AdminLotDetail($lotId: ID!) {
    auctionLot(id: $lotId) {
      id
      lotNumber
      title
      marketingTitle
      status
      startsAt
      scheduledEndAt
      finalCloseTime
      reserveMet
      reservePriceMasked
      currentHighestBidAmount
      currentWinningCustomerId
      bidCount
      extensionCount
      maxExtensions
      buyNowEnabled
      buyNowPrice
      consignor {
        id
        displayName
      }
      product {
        id
        title
      }
      variant {
        id
        title
      }
    }
  }
`;

export const ADMIN_CONSIGNORS_QUERY = `#graphql
  query AdminConsignors($first: Int!) {
    consignors(first: $first) {
      id
      displayName
    }
  }
`;

export const CREATE_AUCTION_MUTATION = `#graphql
  mutation CreateAuction($input: CreateAuctionInput!) {
    createAuction(input: $input) {
      auction {
        id
        title
        status
      }
      userErrors {
        field
        message
      }
    }
  }
`;

export const ADD_AUCTION_LOT_MUTATION = `#graphql
  mutation AddAuctionLot($input: AddAuctionLotInput!) {
    addAuctionLot(input: $input) {
      lot {
        id
        lotNumber
        title
        status
      }
      userErrors {
        field
        message
      }
    }
  }
`;

export const ADMIN_LOT_MANUAL_CONTROL_MUTATION = `#graphql
  mutation AdminLotManualControl($input: LotManualControlInput!) {
    adminLotManualControl(input: $input) {
      lot {
        id
        status
        finalCloseTime
      }
      userErrors {
        field
        message
      }
    }
  }
`;
