use anchor_lang::prelude::*;
use anchor_lang::system_program::{transfer, Transfer};
use anchor_spl::{
    associated_token::AssociatedToken,
    token::{transfer as token_transfer, close_account, Mint, Token, TokenAccount, Transfer as TokenTransfer, CloseAccount},
};

declare_id!("2VSNoJM8EHRWng9ChuBuHSckuGs51uckiNrBZzHQSP2L");

#[program]
pub mod marketplace {
    use super::*;

    pub fn initialize_marketplace(
        ctx: Context<InitializeMarketplace>,
        fee_basis_points: u16,
    ) -> Result<()> {
        require!(fee_basis_points <= 10000, MarketplaceError::InvalidMarketplaceFee);

        let marketplace_config = &mut ctx.accounts.marketplace_config;
        marketplace_config.authority = ctx.accounts.authority.key();
        marketplace_config.treasury = ctx.accounts.treasury.key();
        marketplace_config.fee_basis_points = fee_basis_points;

        Ok(())
    }

    pub fn list_nft(ctx: Context<ListNft>, price: u64) -> Result<()> {
        require!(price > 0, MarketplaceError::InvalidPrice);

        let listing = &mut ctx.accounts.listing;
        listing.seller = ctx.accounts.seller.key();
        listing.nft_mint = ctx.accounts.nft_mint.key();
        listing.price = price;

        token_transfer(
            CpiContext::new(
                ctx.accounts.token_program.to_account_info(),
                TokenTransfer {
                    from: ctx.accounts.seller_nft_account.to_account_info(),
                    to: ctx.accounts.escrow_nft_account.to_account_info(),
                    authority: ctx.accounts.seller.to_account_info(),
                },
            ),
            1,
        )?;

        Ok(())
    }

    pub fn buy_nft(ctx: Context<BuyNft>) -> Result<()> {
        let listing = &ctx.accounts.listing;
        let price = listing.price;

        require!(
            ctx.accounts.buyer.key() != listing.seller,
            MarketplaceError::CannotBuyOwnNFT
        );

        let marketplace_fee = price
            .checked_mul(ctx.accounts.marketplace_config.fee_basis_points as u64)
            .unwrap()
            .checked_div(10000)
            .unwrap();

        let seller_proceeds = price.checked_sub(marketplace_fee).unwrap();

        if marketplace_fee > 0 {
            transfer(
                CpiContext::new(
                    ctx.accounts.system_program.to_account_info(),
                    Transfer {
                        from: ctx.accounts.buyer.to_account_info(),
                        to: ctx.accounts.treasury.to_account_info(),
                    },
                ),
                marketplace_fee,
            )?;
        }

        transfer(
            CpiContext::new(
                ctx.accounts.system_program.to_account_info(),
                Transfer {
                    from: ctx.accounts.buyer.to_account_info(),
                    to: ctx.accounts.seller.to_account_info(),
                },
            ),
            seller_proceeds,
        )?;

        let nft_mint_key = ctx.accounts.nft_mint.key();
        let (listing_pda, bump) = Pubkey::find_program_address(
            &[b"listing", nft_mint_key.as_ref()],
            ctx.program_id
        );
        require_keys_eq!(listing_pda, ctx.accounts.listing.key(), MarketplaceError::InvalidPrice);
        let seeds = &[
            b"listing",
            nft_mint_key.as_ref(),
            &[bump],
        ];
        let signer = &[&seeds[..]];

        token_transfer(
            CpiContext::new_with_signer(
                ctx.accounts.token_program.to_account_info(),
                TokenTransfer {
                    from: ctx.accounts.escrow_nft_account.to_account_info(),
                    to: ctx.accounts.buyer_nft_account.to_account_info(),
                    authority: listing.to_account_info(),
                },
                signer,
            ),
            1,
        )?;

        close_account(
            CpiContext::new_with_signer(
                ctx.accounts.token_program.to_account_info(),
                CloseAccount {
                    account: ctx.accounts.escrow_nft_account.to_account_info(),
                    destination: ctx.accounts.seller.to_account_info(),
                    authority: listing.to_account_info(),
                },
                signer,
            ),
        )?;

        Ok(())
    }

    pub fn cancel_listing(ctx: Context<CancelListing>) -> Result<()> {
        let listing = &ctx.accounts.listing;

        require!(
            ctx.accounts.seller.key() == listing.seller,
            MarketplaceError::UnauthorizedCancellation
        );

        let nft_mint_key = ctx.accounts.nft_mint.key();
        let (listing_pda, bump) = Pubkey::find_program_address(
            &[b"listing", nft_mint_key.as_ref()],
            ctx.program_id
        );
        require_keys_eq!(listing_pda, ctx.accounts.listing.key(), MarketplaceError::InvalidPrice);
        let seeds = &[
            b"listing",
            nft_mint_key.as_ref(),
            &[bump],
        ];
        let signer = &[&seeds[..]];

        token_transfer(
            CpiContext::new_with_signer(
                ctx.accounts.token_program.to_account_info(),
                TokenTransfer {
                    from: ctx.accounts.escrow_nft_account.to_account_info(),
                    to: ctx.accounts.seller_nft_account.to_account_info(),
                    authority: listing.to_account_info(),
                },
                signer,
            ),
            1,
        )?;

        close_account(
            CpiContext::new_with_signer(
                ctx.accounts.token_program.to_account_info(),
                CloseAccount {
                    account: ctx.accounts.escrow_nft_account.to_account_info(),
                    destination: ctx.accounts.seller.to_account_info(),
                    authority: listing.to_account_info(),
                },
                signer,
            ),
        )?;

        Ok(())
    }
}

#[account]
pub struct MarketplaceConfig {
    pub authority: Pubkey,
    pub treasury: Pubkey,
    pub fee_basis_points: u16,
}

impl MarketplaceConfig {
    pub const LEN: usize = 8 + 32 + 32 + 2;
}

#[account]
pub struct Listing {
    pub seller: Pubkey,
    pub nft_mint: Pubkey,
    pub price: u64,
}

impl Listing {
    pub const LEN: usize = 8 + 32 + 32 + 8;
}

#[derive(Accounts)]
pub struct InitializeMarketplace<'info> {
    #[account(
        init,
        payer = authority,
        space = MarketplaceConfig::LEN,
        seeds = [b"marketplace"],
        bump
    )]
    pub marketplace_config: Account<'info, MarketplaceConfig>,

    #[account(mut)]
    pub authority: Signer<'info>,

    pub treasury: UncheckedAccount<'info>,

    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct ListNft<'info> {
    #[account(
        init,
        payer = seller,
        space = Listing::LEN,
        seeds = [b"listing", nft_mint.key().as_ref()],
        bump
    )]
    pub listing: Account<'info, Listing>,

    #[account(mut)]
    pub seller: Signer<'info>,

    pub nft_mint: Account<'info, Mint>,

    #[account(
        mut,
        associated_token::mint = nft_mint,
        associated_token::authority = seller,
    )]
    pub seller_nft_account: Account<'info, TokenAccount>,

    #[account(
        init,
        payer = seller,
        associated_token::mint = nft_mint,
        associated_token::authority = listing
    )]
    pub escrow_nft_account: Account<'info, TokenAccount>,

    pub token_program: Program<'info, Token>,
    pub associated_token_program: Program<'info, AssociatedToken>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct BuyNft<'info> {
    pub marketplace_config: Account<'info, MarketplaceConfig>,

    #[account(
        mut,
        seeds = [b"listing", nft_mint.key().as_ref()],
        bump,
        close = seller,
        has_one = seller,
        has_one = nft_mint
    )]
    pub listing: Account<'info, Listing>,

    #[account(mut)]
    pub buyer: Signer<'info>,

    #[account(mut)]
    pub seller: UncheckedAccount<'info>,

    pub nft_mint: Account<'info, Mint>,

    #[account(
        mut,
        associated_token::mint = nft_mint,
        associated_token::authority = listing,
    )]
    pub escrow_nft_account: Account<'info, TokenAccount>,

    #[account(
        init,
        payer = buyer,
        associated_token::mint = nft_mint,
        associated_token::authority = buyer
    )]
    pub buyer_nft_account: Account<'info, TokenAccount>,

    #[account(
        mut,
        address = marketplace_config.treasury
    )]
    pub treasury: UncheckedAccount<'info>,

    pub token_program: Program<'info, Token>,
    pub associated_token_program: Program<'info, AssociatedToken>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct CancelListing<'info> {
    #[account(
        seeds = [b"marketplace"],
        bump
    )]
    pub marketplace_config: Account<'info, MarketplaceConfig>,

    #[account(
        mut,
        seeds = [b"listing", nft_mint.key().as_ref()],
        bump,
        close = seller,
        has_one = seller,
        has_one = nft_mint
    )]
    pub listing: Account<'info, Listing>,

    #[account(mut)]
    pub seller: Signer<'info>,

    pub nft_mint: Account<'info, Mint>,

    #[account(
        mut,
        associated_token::mint = nft_mint,
        associated_token::authority = listing,
    )]
    pub escrow_nft_account: Account<'info, TokenAccount>,

    #[account(
        mut,
        associated_token::mint = nft_mint,
        associated_token::authority = seller,
    )]
    pub seller_nft_account: Account<'info, TokenAccount>,

    pub token_program: Program<'info, Token>,
    pub associated_token_program: Program<'info, AssociatedToken>,
    pub system_program: Program<'info, System>,
}

#[error_code]
pub enum MarketplaceError {
    #[msg("Price must be greater than 0")]
    InvalidPrice = 6000,
    
    #[msg("Cannot buy your own NFT")]
    CannotBuyOwnNFT = 6001,
    
    #[msg("Only seller can cancel listing")]
    UnauthorizedCancellation = 6003,

    #[msg("Invalid marketplace fee (max 10000 basis points)")]
    InvalidMarketplaceFee = 6005,
}
